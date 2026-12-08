import {
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

export abstract class IntervalWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  protected readonly logger = new Logger(this.constructor.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  protected abstract readonly intervalMs: number;
  protected readonly batchSize: number = 20;
  protected abstract processOne(): Promise<boolean>;

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (let i = 0; i < this.batchSize; i++) {
        if (!(await this.processOne())) break;
      }
    } catch (err) {
      this.logger.error(err);
    } finally {
      this.running = false;
    }
  }
}
