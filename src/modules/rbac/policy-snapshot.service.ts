// src/modules/rbac/policy-snapshot.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ReadinessService } from '@/core/health/readiness.service';

export interface PolicySnapshot {
  version: number;
  /** userId → {'users@read', 'users@update', ...} */
  permissionsByUser: ReadonlyMap<string, ReadonlySet<string>>;
}

const NO_PERMISSIONS: ReadonlySet<string> = new Set();

@Injectable()
export class PolicySnapshotService {
  private readonly logger = new Logger(PolicySnapshotService.name);
  private snapshot: PolicySnapshot | null = null;
  private reloading: Promise<PolicySnapshot> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly readiness: ReadinessService,
  ) {}

  /** Actual snapshot. Throws if DB is unavailable or loading failed. */
  async getFresh(): Promise<PolicySnapshot> {
    try {
      const [row] = await this.dataSource.query<{ version: string }[]>(
        `SELECT version FROM rbac_policy_state WHERE id = 1`,
      );
      const dbVersion = Number(row.version);
      if (this.snapshot && this.snapshot.version >= dbVersion) {
        return this.snapshot;
      }

      this.reloading ??= this.load().finally(() => {
        this.reloading = null;
      });
      return await this.reloading;
    } catch (e) {
      this.logger.error('RBAC snapshot unavailable', e as Error);
      this.readiness.set('rbacSnapshot', false);
      throw e;
    }
  }

  permissionsOf(snapshot: PolicySnapshot, userId: string): ReadonlySet<string> {
    return snapshot.permissionsByUser.get(userId) ?? NO_PERMISSIONS;
  }

  private load(): Promise<PolicySnapshot> {
    return this.dataSource.transaction('REPEATABLE READ', async (em) => {
      const [state] = await em.query<{ version: string }[]>(
        `SELECT version FROM rbac_policy_state WHERE id = 1`,
      );

      const rows = await em.query<
        { user_id: string; perm: string; action: string }[]
      >(`
          SELECT DISTINCT ur.user_id, p.name AS perm, pa.name AS action
          FROM user_roles ur
          JOIN grants g              ON g.role_id = ur.role_id
          JOIN permissions p         ON p.id = g.permission_id
          JOIN permission_actions pa ON pa.permission_id = p.id
          LEFT JOIN grant_actions ga ON ga.grant_id = g.id
                                    AND ga.permission_action_id = pa.id
          WHERE g.all_actions OR ga.grant_id IS NOT NULL`);

      const permissionsByUser = new Map<string, Set<string>>();
      for (const r of rows) {
        let set = permissionsByUser.get(r.user_id);
        if (!set) permissionsByUser.set(r.user_id, (set = new Set()));
        set.add(`${r.perm}@${r.action}`);
      }

      const next: PolicySnapshot = {
        version: Number(state.version),
        permissionsByUser,
      };
      this.snapshot = next;
      this.readiness.set('rbacSnapshot', true);
      this.logger.log(`RBAC snapshot v${next.version}: ${rows.length} rows`);
      return next;
    });
  }
}
