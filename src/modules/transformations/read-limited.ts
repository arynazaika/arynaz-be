import { AppException } from '@/core/errors/app-exception';
import { addAbortSignal, type Readable } from 'node:stream';

export async function readLimited(
  stream: Readable,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Buffer> {
  addAbortSignal(signal, stream); // stop reading a slow upload on timeout
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > maxBytes) throw new AppException('payload_too_large', 413);
    chunks.push(buf);
  }

  // @fastify/multipart when exceeding its own fileSize limit does not throw an error,
  // but silently truncates the stream and sets truncated = true
  if ((stream as Readable & { truncated?: boolean }).truncated) {
    throw new AppException('payload_too_large', 413);
  }
  return Buffer.concat(chunks);
}
