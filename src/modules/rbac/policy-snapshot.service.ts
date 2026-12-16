import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ReadinessService } from '@/core/health/readiness.service';
import { buildPolicy, PolicyGraph, PolicyRows } from './policy-graph';

export interface PolicySnapshot {
  version: number;
  /** userId → {'users@read', 'users@update', ...} */
  permissionsByUser: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface FullPolicySnapshot extends PolicySnapshot {
  graph: PolicyGraph;
}

const NO_PERMISSIONS: ReadonlySet<string> = new Set();
const MAX_LOADS_PER_REQUEST = 3;

@Injectable()
export class PolicySnapshotService {
  private readonly logger = new Logger(PolicySnapshotService.name);
  private snapshot: FullPolicySnapshot | null = null;
  private reloading: Promise<FullPolicySnapshot> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly readiness: ReadinessService,
  ) {}

  async getFresh(): Promise<FullPolicySnapshot> {
    try {
      const [row] = await this.dataSource.query<{ version: string }[]>(
        `SELECT version FROM rbac_policy_state WHERE id = 1`,
      );
      const dbVersion = Number(row.version);

      let current = this.snapshot;
      for (let i = 0; !current || current.version < dbVersion; i++) {
        if (i === MAX_LOADS_PER_REQUEST) {
          throw new Error(
            `RBAC snapshot v${current?.version ?? 'none'} is behind DB version v${dbVersion}`,
          );
        }
        this.reloading ??= this.load().finally(() => {
          this.reloading = null;
        });
        current = await this.reloading;
      }
      return current;
    } catch (e) {
      this.logger.error('RBAC snapshot unavailable', e as Error);
      this.readiness.set('rbacSnapshot', false);
      throw e;
    }
  }

  permissionsOf(snapshot: PolicySnapshot, userId: string): ReadonlySet<string> {
    return snapshot.permissionsByUser.get(userId) ?? NO_PERMISSIONS;
  }

  private async load(): Promise<FullPolicySnapshot> {
    const rows = await this.dataSource.transaction('REPEATABLE READ', (em) =>
      this.readRows(em),
    );

    const built = buildPolicy(rows);
    if (built.catalogDrift.length > 0) {
      this.logger.warn(
        `RBAC catalog entries missing from the DB: ${built.catalogDrift.join(', ')}`,
      );
    }

    const next: FullPolicySnapshot = {
      version: built.version,
      graph: built.graph,
      permissionsByUser: built.permissionsByUser,
    };

    if (!this.snapshot || next.version >= this.snapshot.version) {
      this.snapshot = next;
    }
    this.readiness.set('rbacSnapshot', true);
    this.logger.log(
      `RBAC snapshot v${next.version}: ${next.graph.roles.size} roles, ` +
        `${next.graph.permissions.size} permissions, ${next.graph.grants.size} grants, ` +
        `${next.graph.userRoles.size} users with roles`,
    );
    return next;
  }

  private async readRows(em: EntityManager): Promise<PolicyRows> {
    const [state] = await em.query<{ version: string }[]>(
      `SELECT version FROM rbac_policy_state WHERE id = 1`,
    );
    return {
      version: state.version,
      roles: await em.query(`SELECT id, name FROM roles`),
      permissions: await em.query(`SELECT id, name FROM permissions`),
      actions: await em.query(
        `SELECT id, permission_id, name FROM permission_actions`,
      ),
      grants: await em.query(
        `SELECT id, role_id, permission_id, all_actions FROM grants`,
      ),
      grantActions: await em.query(
        `SELECT grant_id, permission_action_id FROM grant_actions`,
      ),
      userRoles: await em.query(`SELECT user_id, role_id FROM user_roles`),
    };
  }
}
