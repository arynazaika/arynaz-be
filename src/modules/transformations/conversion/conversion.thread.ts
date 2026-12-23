import { AppException, type ErrorCode } from '@/core/errors/app-exception';
import { convertImage } from '@/modules/transformations/images/image-converter';
import type { ImageOutputFormat } from '@/modules/transformations/mime';
import {
  type TextFormat,
  convertText,
} from '@/modules/transformations/text/text-formats';

/**
 * Entry point of a pool thread (see ConversionPoolService). It may be killed at
 * any moment, so it must not touch the database, the storage or files.
 */

export type ConversionTask =
  | { kind: 'text'; input: Uint8Array; from: TextFormat; to: TextFormat }
  | {
      kind: 'image';
      input: Uint8Array;
      to: ImageOutputFormat;
      quality: number;
      timeoutSeconds: number;
    };

/** Errors are returned as data: AppException loses its class between threads */
export type ConversionReply =
  | { ok: true; from: string; data: Uint8Array }
  | { ok: false; code: ErrorCode; status: number };

export default async function run(
  task: ConversionTask,
): Promise<ConversionReply> {
  // A Buffer arrives from the other thread as a plain Uint8Array
  const input = Buffer.from(
    task.input.buffer,
    task.input.byteOffset,
    task.input.byteLength,
  );

  try {
    if (task.kind === 'text') {
      const text = convertText(input.toString('utf8'), task.from, task.to);
      return { ok: true, from: task.from, data: Buffer.from(text) };
    }
    const image = await convertImage(
      input,
      task.to,
      task.quality,
      task.timeoutSeconds,
    );
    return { ok: true, ...image };
  } catch (err) {
    if (!(err instanceof AppException)) throw err;
    const { code } = err.getResponse() as { code: ErrorCode };
    return { ok: false, code, status: err.getStatus() };
  }
}
