import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { join } from 'node:path';
import { Piscina } from 'piscina';

import { ConfigService } from '@/core/config/config.service';
import { AppException } from '@/core/errors/app-exception';

import type { ConversionReply, ConversionTask } from './conversion.thread';

export interface ConversionResult {
  from: string;
  data: Buffer;
}

type ThreadOptions = Pick<
  NonNullable<ConstructorParameters<typeof Piscina>[0]>,
  'filename' | 'execArgv' | 'env'
>;

/**
 * Runs conversions in worker threads. Parsers are synchronous, so on the main
 * thread they would block every request, and killing the thread is the only way
 * to stop them.
 */
@Injectable()
export class ConversionPoolService implements OnApplicationShutdown {
  readonly timeoutMs: number;

  private readonly logger = new Logger(ConversionPoolService.name);
  private readonly pool: Piscina<ConversionTask, ConversionReply>;
  private readonly busyUsers = new Set<string>();
  private readonly maxTasks: number;
  private tasks = 0; // running and queued

  constructor(config: ConfigService) {
    const size = Number(config.get('CONVERT_POOL_SIZE'));
    this.timeoutMs = Number(config.get('CONVERT_TIMEOUT_MS'));

    this.maxTasks = size + Number(config.get('CONVERT_QUEUE_MAX'));

    this.pool = new Piscina({
      ...this.threadOptions(),
      minThreads: size, // keep threads warm: a cold start loads sharp and parsers
      maxThreads: size,
      // Limits the JS heap only. Buffers and sharp memory are bounded by the
      // upload size and limitInputPixels
      resourceLimits: {
        maxOldGenerationSizeMb: Number(config.get('CONVERT_WORKER_HEAP_MB')),
      },
    });
    // Without a listener, a failure of an idle thread would crash the process
    this.pool.on('error', (err) => this.logger.error(err));
  }

  async onApplicationShutdown() {
    await this.pool.destroy();
  }

  /** One conversion per user at a time, so that one user cannot fill the pool */
  async withUserSlot<T>(userId: string, work: () => Promise<T>): Promise<T> {
    if (this.busyUsers.has(userId)) {
      throw new AppException('rate_limit_exceeded', 429);
    }
    this.busyUsers.add(userId);
    try {
      return await work();
    } finally {
      this.busyUsers.delete(userId);
    }
  }

  /** Aborting the signal removes a queued task or kills the running thread */
  async run(
    task: ConversionTask,
    signal: AbortSignal,
  ): Promise<ConversionResult> {
    // Piscina does not apply its own maxQueue to tasks with an abort signal
    if (this.tasks >= this.maxTasks) {
      throw new AppException('service_unavailable', 503);
    }

    let reply: ConversionReply;
    this.tasks++;
    try {
      reply = await this.pool.run(task, { signal });
    } catch (err) {
      throw this.toAppException(err);
    } finally {
      this.tasks--;
    }
    if (!reply.ok) throw new AppException(reply.code, reply.status);

    const { buffer, byteOffset, byteLength } = reply.data;
    return {
      from: reply.from,
      data: Buffer.from(buffer, byteOffset, byteLength),
    };
  }

  /** Overridden in tests, where the thread runs from TypeScript */
  protected threadOptions(): ThreadOptions {
    return { filename: join(__dirname, 'conversion.thread.js') };
  }

  private toAppException(err: unknown): unknown {
    if ((err as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY') {
      this.logger.warn('Conversion ran out of memory');
      return new AppException('payload_too_large', 413);
    }
    return err;
  }
}
