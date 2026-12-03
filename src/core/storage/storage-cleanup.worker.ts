import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { IntervalWorker } from '@/core/workers/interval-worker';

import { StorageAdapter } from './storage.adapter';

@Injectable()
export class StorageCleanupWorker extends IntervalWorker {
  protected readonly intervalMs = 30_000;

  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageAdapter,
  ) {
    super();
  }

  protected processOne(): Promise<boolean> {
    // Everything inside is one transaction: the row lock is held while we are here
    return this.dataSource.transaction(async (em) => {
      // Take the oldest free job and lock it
      const [job] = await em.query<{ id: string; storage_key: string }[]>(
        `SELECT id, storage_key FROM storage_cleanup_jobs
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
      );
      if (!job) return false;

      await this.storage.delete(job.storage_key);
      await em.query(`DELETE FROM storage_cleanup_jobs WHERE id = $1`, [
        job.id,
      ]);
      this.logger.log(`Deleted ${job.storage_key}`);
      return true;
    });
  }
}
