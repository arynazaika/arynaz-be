import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { PERMISSION_CATALOG } from '@/core/security/permission-catalog';
import { bumpPolicyVersion, lockPolicy } from './policy-version';
import { countActiveManagers } from './rbac-admin.service';
import { PolicySnapshotService } from './policy-snapshot.service';

const BOOTSTRAP_LOCK_KEY = 424242;
const USER_ROLE_ACTIONS = {
  users: ['read', 'update', 'delete'],
  transformations: ['convert', 'history', 'download'],
} as const;

@Injectable()
export class RbacBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RbacBootstrapService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly policy: PolicySnapshotService,
  ) {}

  async onApplicationBootstrap() {
    await this.dataSource.transaction(async (em) => {
      await em.query(`SELECT pg_advisory_xact_lock($1)`, [BOOTSTRAP_LOCK_KEY]);

      await lockPolicy(em);

      const seeded = await this.seedIfEmpty(em);
      if (seeded || (await countActiveManagers(em)) === 0) {
        const assigned = await this.assignBootstrapAdmin(em);
        if (seeded || assigned) await bumpPolicyVersion(em);
      }
    });

    try {
      await this.policy.getFresh();
    } catch (err) {
      // Non-fatal: the snapshot will be loaded lazily on first use.
      this.logger.warn(`Failed to warm up policy snapshot: ${String(err)}`);
    }
  }

  private async seedIfEmpty(em: EntityManager): Promise<boolean> {
    const [{ empty }] = await em.query<{ empty: boolean }[]>(
      `SELECT NOT EXISTS (SELECT 1 FROM roles)
          AND NOT EXISTS (SELECT 1 FROM permissions) AS empty`,
    );

    if (!empty) return false;

    // 1. Permissions and their actions from the catalog
    const permIds: Record<string, string> = {};
    for (const [perm, actions] of Object.entries(PERMISSION_CATALOG)) {
      const [row] = await em.query<{ id: string }[]>(
        `INSERT INTO permissions (name) VALUES ($1) RETURNING id`,
        [perm],
      );
      permIds[perm] = row.id;
      await em.query(
        `INSERT INTO permission_actions (permission_id, name)
         SELECT $1, unnest($2::text[])`,
        [row.id, actions],
      );
    }

    // 2. Roles: user (default) and admin (full access)
    const [userRole] = await em.query<{ id: string }[]>(
      `INSERT INTO roles (name, description) VALUES ('user', 'Default role') RETURNING id`,
    );
    const [adminRole] = await em.query<{ id: string }[]>(
      `INSERT INTO roles (name, description) VALUES ('admin', 'Full access') RETURNING id`,
    );

    // 3. admin: all actions of all three permissions (all_actions = true)
    for (const permId of Object.values(permIds)) {
      await em.query(
        `INSERT INTO grants (role_id, permission_id, all_actions) VALUES ($1, $2, true)`,
        [adminRole.id, permId],
      );
    }

    // 4. user: only the specified actions
    for (const [perm, actions] of Object.entries(USER_ROLE_ACTIONS)) {
      const [grant] = await em.query<{ id: string }[]>(
        `INSERT INTO grants (role_id, permission_id) VALUES ($1, $2) RETURNING id`,
        [userRole.id, permIds[perm]],
      );
      await em.query(
        `INSERT INTO grant_actions (grant_id, permission_action_id)
         SELECT $1, id FROM permission_actions
         WHERE permission_id = $2 AND name = ANY($3::text[])`,
        [grant.id, permIds[perm], actions],
      );
    }

    // 5. All active users without roles get the user role
    await em.query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT u.id, $1 FROM users u
       WHERE u.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)`,
      [userRole.id],
    );

    this.logger.log('RBAC tables seeded');
    return true;
  }

  private async assignBootstrapAdmin(em: EntityManager): Promise<boolean> {
    const adminUserId = this.config.get('RBAC_BOOTSTRAP_ADMIN_USER_ID');
    if (!adminUserId) {
      this.logger.error(
        'No user has rbac@manage and RBAC_BOOTSTRAP_ADMIN_USER_ID is not set',
      );
      return false;
    }

    const inserted = await em.query<{ user_id: string }[]>(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT u.id, r.id FROM users u, roles r
       WHERE u.id = $1 AND r.name = 'admin'
       ON CONFLICT DO NOTHING
       RETURNING user_id`,
      [adminUserId],
    );

    if (inserted.length > 0) {
      this.logger.log(`Role admin assigned to ${adminUserId}`);
      return true;
    }
    const [{ exists }] = await em.query<{ exists: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM users WHERE id = $1) AS exists`,
      [adminUserId],
    );
    this.logger.error(
      exists
        ? `No active user has rbac@manage; ${adminUserId} already has role admin (or it is missing) — check user status and admin grants`
        : `No user has rbac@manage; RBAC_BOOTSTRAP_ADMIN_USER_ID=${adminUserId}: no such user`,
    );
    return false;
  }
}
