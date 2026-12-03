import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { StorageAdapter } from './storage.adapter';
import type { Readable } from 'node:stream';

export class LocalStorageAdapter extends StorageAdapter {
  constructor(private readonly root: string) {
    super();
  }

  private pathFor(key: string) {
    if (!/^[a-z0-9/._-]+$/i.test(key) || key.includes('..'))
      throw new Error('Invalid storage key');
    return join(this.root, key);
  }

  async put(key: string, body: Readable) {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await pipeline(body, createWriteStream(path));
    } catch (err) {
      await rm(path, { force: true });
      throw err;
    }
  }

  get(key: string) {
    return Promise.resolve(createReadStream(this.pathFor(key)));
  }

  async delete(key: string) {
    await rm(this.pathFor(key), { force: true });
  }
}
