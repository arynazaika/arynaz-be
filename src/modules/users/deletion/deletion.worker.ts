import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { IntervalWorker } from '@/core/workers/interval-worker';

import { AccountEraser } from './erasers';

export const ACCOUNT_ERASERS = Symbol('ACCOUNT_ERASERS');

@Injectable()
export class DeletionWorker extends IntervalWorker {
  protected readonly intervalMs = 10_000;

  constructor(
    private readonly dataSource: DataSource,
    @Inject(ACCOUNT_ERASERS) private readonly erasers: AccountEraser[],
  ) {
    super();
  }

  protected async processOne(): Promise<boolean> {
    return this.dataSource.transaction(async (em) => {
      const [job] = await em.query<{ id: string; user_id: string }[]>(
        `SELECT id, user_id FROM account_deletion_jobs
          WHERE status = 'deleting'
          ORDER BY created_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED`,
      );
      if (!job) return false;

      for (const eraser of this.erasers) {
        await eraser.erase(em, job.user_id);
        this.logger.log(`job ${job.id}: ${eraser.name} done`);
      }

      await em.query(
        `UPDATE users SET status = 'deleted', updated_at = now() WHERE id = $1`,
        [job.user_id],
      );
      await em.query(
        `UPDATE account_deletion_jobs SET status = 'deleted', finished_at = now() WHERE id = $1`,
        [job.id],
      );
      return true;
    });
  }
}
