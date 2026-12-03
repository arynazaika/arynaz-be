import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { DataSource, EntityManager } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { StorageAdapter } from '@/core/storage/storage.adapter';

import { User } from './user.entity';

const MAX_SIDE = 4096;
const AVATAR_SIDE = 1024;
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const SHARP_OPTIONS = { limitInputPixels: MAX_SIDE * MAX_SIDE };

export function enqueueStorageCleanup(em: EntityManager, key: string) {
  return em.query(
    `INSERT INTO storage_cleanup_jobs (storage_key) VALUES ($1)`,
    [key],
  );
}

@Injectable()
export class AvatarService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageAdapter,
  ) {}

  async replace(userId: string, input: Buffer): Promise<User> {
    const webp = await this.toAvatarWebp(input);
    const key = `avatars/${randomUUID()}.webp`;

    await this.storage.put(key, Readable.from(webp), 'image/webp');

    try {
      return await this.dataSource.transaction(async (em) => {
        const user = await em.findOne(User, {
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!user) throw new AppException('not_found', 404);
        if (user.photoKey) await enqueueStorageCleanup(em, user.photoKey);
        user.photoKey = key;
        return em.save(user);
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  remove(userId: string): Promise<User> {
    return this.dataSource.transaction(async (em) => {
      const user = await em.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new AppException('not_found', 404);
      if (user.photoKey) {
        await enqueueStorageCleanup(em, user.photoKey);
        user.photoKey = null;
        return em.save(user);
      }
      return user;
    });
  }

  async open(userId: string): Promise<Readable> {
    const user = await this.dataSource
      .getRepository(User)
      .findOneBy({ id: userId });
    if (!user?.photoKey) throw new AppException('not_found', 404);
    return this.storage.get(user.photoKey);
  }

  private async toAvatarWebp(input: Buffer): Promise<Buffer> {
    let meta: sharp.Metadata;
    try {
      meta = await sharp(input, SHARP_OPTIONS).metadata();
    } catch {
      throw new AppException('unsupported_media_type', 415);
    }

    if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
      throw new AppException('unsupported_media_type', 415);
    }
    if ((meta.width ?? 0) > MAX_SIDE || (meta.height ?? 0) > MAX_SIDE) {
      throw new AppException('bad_request', 400);
    }

    try {
      return await sharp(input, SHARP_OPTIONS)
        .rotate()
        .resize(AVATAR_SIDE, AVATAR_SIDE, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      throw new AppException('bad_request', 400);
    }
  }
}
