import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { EntityManager } from 'typeorm';

import { StorageAdapter } from '@/core/storage/storage.adapter';
import { enqueueStorageCleanup } from '@/modules/users/avatar.service';

export interface AccountEraser {
  readonly name: string;
  erase(em: EntityManager, userId: string): Promise<void>;
}

@Injectable()
export class AvatarEraser implements AccountEraser {
  readonly name = 'avatar';
  constructor(private readonly storage: StorageAdapter) {}

  async erase(em: EntityManager, userId: string) {
    const [row] = await em.query<{ photo_key: string | null }[]>(
      `SELECT photo_key FROM users WHERE id = $1`,
      [userId],
    );
    if (row?.photo_key) {
      await this.storage.delete(row.photo_key);
      await em.query(`UPDATE users SET photo_key = NULL WHERE id = $1`, [
        userId,
      ]);
    }
  }
}

@Injectable()
export class PersonalDataEraser implements AccountEraser {
  readonly name = 'personal-data';

  async erase(em: EntityManager, userId: string) {
    const masked = `deleted.${randomBytes(16).toString('hex')}@example.invalid`;
    await em.query(
      `UPDATE users SET email = $2, display_name = NULL, updated_at = now() WHERE id = $1`,
      [userId, masked],
    );
  }
}

@Injectable()
export class DataPurgeEraser implements AccountEraser {
  readonly name = 'data-purge';

  async erase(em: EntityManager, userId: string) {
    for (const table of [
      'registration_challenges',
      'login_challenges',
      'email_change_challenges',
    ]) {
      await em.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }

    const stored = await em.query<{ storage_key: string }[]>(
      `SELECT storage_key FROM transformation_history
        WHERE user_id = $1 AND storage_key IS NOT NULL`,
      [userId],
    );
    for (const { storage_key } of stored) {
      await enqueueStorageCleanup(em, storage_key);
    }
    await em.query(`DELETE FROM transformation_history WHERE user_id = $1`, [
      userId,
    ]);
  }
}
