import type { Readable } from 'node:stream';

export abstract class StorageAdapter {
  abstract put(key: string, body: Readable, contentType: string): Promise<void>;
  abstract get(key: string): Promise<Readable>;
  abstract delete(key: string): Promise<void>;
}
