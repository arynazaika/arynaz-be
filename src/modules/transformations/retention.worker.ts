import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { IntervalWorker } from '@/core/workers/interval-worker';
import { enqueueStorageCleanup } from '@/modules/users/avatar.service';

export const RETENTION_DAYS = 90;

/**
 * Once a day, marks saved results older than 90 days as 'expired'.
 * The file itself is deleted by StorageCleanupWorker: here we only put it in the queue
 * in the same transaction, so the file will not be lost even if the process crashes.
 */
@Injectable()
export class TransformationRetentionWorker extends IntervalWorker {
  protected readonly intervalMs = 24 * 60 * 60 * 1000;
  protected readonly batchSize = 10_000;

  constructor(private readonly dataSource: DataSource) {
    super();
  }

  protected processOne(): Promise<boolean> {
    return this.dataSource.transaction(async (em) => {
      const [item] = await em.query<{ id: string; storage_key: string }[]>(
        `SELECT id, storage_key FROM transformation_history
          WHERE storage_status = 'stored'
            AND created_at < now() - make_interval(days => $1)
          LIMIT 1
          FOR UPDATE SKIP LOCKED`,
        [RETENTION_DAYS],
      );
      if (!item) return false;

      await enqueueStorageCleanup(em, item.storage_key);
      await em.query(
        `UPDATE transformation_history
            SET storage_status = 'expired', storage_key = NULL
          WHERE id = $1`,
        [item.id],
      );
      return true;
    });
  }
}
