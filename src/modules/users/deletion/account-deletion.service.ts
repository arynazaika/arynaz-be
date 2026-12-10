import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { lockPolicy } from '@/modules/rbac/policy-version';
import { RbacAdminService } from '@/modules/rbac/rbac-admin.service';

export type DeletionStatus = 'deleting' | 'deleted';

export interface DeletionJob {
  jobId: string;
  status: DeletionStatus;
}

const KEY_RE = /^[0-9a-f]{32}$/i;

@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly rbac: RbacAdminService,
  ) {}

  async request(userId: string, idempotencyKey?: string): Promise<DeletionJob> {
    if (idempotencyKey !== undefined && !KEY_RE.test(idempotencyKey)) {
      throw new AppException('bad_request', 400);
    }

    return this.dataSource.transaction(async (em) => {
      // Serialize with RBAC admin writes and other deletions: otherwise two
      // concurrent transactions can each see the other admin as active and
      // both pass assertManagerExists, leaving 0 managers. Must come before
      // the users row lock to keep lock order consistent with RBAC writes.
      await lockPolicy(em);

      const [user] = await em.query<{ id: string }[]>(
        `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
        [userId],
      );
      if (!user) throw new AppException('not_found', 404);

      const [existing] = await em.query<
        { id: string; status: DeletionStatus }[]
      >(`SELECT id, status FROM account_deletion_jobs WHERE user_id = $1`, [
        userId,
      ]);
      if (existing) return { jobId: existing.id, status: existing.status };

      const jobId =
        idempotencyKey?.toLowerCase() ?? randomBytes(16).toString('hex');
      await em.query(
        `UPDATE users SET status = 'deleting', updated_at = now() WHERE id = $1`,
        [userId],
      );
      await em.query(
        `INSERT INTO account_deletion_jobs (id, user_id) VALUES ($1, $2)`,
        [jobId, userId],
      );

      // if this was the last admin → the method will throw 409 → the transaction will roll back steps 3 and 4.
      await this.rbac.assertManagerExists(em);

      return { jobId, status: 'deleting' as const };
    });
  }
}
