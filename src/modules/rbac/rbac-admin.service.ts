import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';

import { GrantDto, PermissionDto, RoleDto } from './dto/rbac.dto';
import { bumpPolicyVersion } from './policy-version';

const ROLE_COLUMNS = `id, name, description,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const PERMISSION_SELECT = `
  SELECT p.id, p.name, p.description,
         p.created_at AS "createdAt", p.updated_at AS "updatedAt",
         coalesce(array_agg(pa.name ORDER BY pa.name)
                  FILTER (WHERE pa.id IS NOT NULL), '{}') AS actions
  FROM permissions p
  LEFT JOIN permission_actions pa ON pa.permission_id = p.id`;

const GRANT_SELECT = `
  SELECT g.id, g.role_id AS "roleId", g.permission_id AS "permissionId",
         g.all_actions AS "allActions",
         coalesce(array_agg(pa.name ORDER BY pa.name)
                  FILTER (WHERE pa.id IS NOT NULL), '{}') AS actions,
         g.created_at AS "createdAt", g.updated_at AS "updatedAt"
  FROM grants g
  LEFT JOIN grant_actions ga      ON ga.grant_id = g.id
  LEFT JOIN permission_actions pa ON pa.id = ga.permission_action_id`;

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PermissionRow extends RoleRow {
  actions: string[];
}

export interface GrantRow {
  id: string;
  roleId: string;
  permissionId: string;
  allActions: boolean;
  actions: string[];
  createdAt: Date;
  updatedAt: Date;
}

type IdRow = { id: string };
/** What em.query() returns for UPDATE / DELETE in Postgres */
type Affected<T> = [T[], number];

const notFound = () => new AppException('not_found', 404);
const conflict = () => new AppException('conflict', 409);

/** Number of ACTIVE users that hold rbac@manage (same logic as the snapshot) */
export async function countActiveManagers(em: EntityManager): Promise<number> {
  const [{ count }] = await em.query<{ count: number }[]>(`
      SELECT count(DISTINCT u.id)::int AS count
      FROM users u
      JOIN user_roles ur         ON ur.user_id = u.id
      JOIN grants g              ON g.role_id = ur.role_id
      JOIN permissions p         ON p.id = g.permission_id AND p.name = 'rbac'
      JOIN permission_actions pa ON pa.permission_id = p.id AND pa.name = 'manage'
      LEFT JOIN grant_actions ga ON ga.grant_id = g.id
                                AND ga.permission_action_id = pa.id
      WHERE u.status = 'active'
        AND (g.all_actions OR ga.grant_id IS NOT NULL)`);
  return count;
}

/**
 * Note on TypeORM + Postgres: em.query() returns an array of rows for
 * SELECT / INSERT ... RETURNING, but a pair [rows, affectedCount] for
 * UPDATE / DELETE. Hence `const [rows] = ...` and `const [, deleted] = ...`.
 */
@Injectable()
export class RbacAdminService {
  constructor(private readonly dataSource: DataSource) {}

  // ===== Roles =====

  listRoles() {
    return this.dataSource.query<RoleRow[]>(
      `SELECT ${ROLE_COLUMNS} FROM roles ORDER BY name`,
    );
  }

  createRole(dto: RoleDto) {
    return this.write(async (em) => {
      // Duplicate name → UNIQUE → 23505 → AllExceptionsFilter returns 409
      const [role] = await em.query<RoleRow[]>(
        `INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING ${ROLE_COLUMNS}`,
        [dto.name, dto.description ?? null],
      );
      return role;
    });
  }

  updateRole(roleId: string, dto: RoleDto) {
    return this.write(async (em) => {
      const [rows] = await em.query<Affected<RoleRow>>(
        `UPDATE roles SET name = $2, description = $3, updated_at = now()
         WHERE id = $1 RETURNING ${ROLE_COLUMNS}`,
        [roleId, dto.name, dto.description ?? null],
      );
      if (rows.length === 0) throw notFound();
      return rows[0];
    });
  }

  deleteRole(roleId: string) {
    return this.write(async (em) => {
      // grants reference roles with CASCADE — the DB would silently delete them.
      // The spec requires 409 instead.
      const [{ used }] = await em.query<{ used: boolean }[]>(
        `SELECT EXISTS (SELECT 1 FROM grants WHERE role_id = $1) AS used`,
        [roleId],
      );
      if (used) throw conflict();
      // Assigned to users → user_roles RESTRICT → 23503 → 409 automatically
      const [, deleted] = await em.query<Affected<unknown>>(
        `DELETE FROM roles WHERE id = $1`,
        [roleId],
      );
      if (deleted === 0) throw notFound();
    });
  }

  // ===== Permissions =====

  listPermissions() {
    return this.dataSource.query<PermissionRow[]>(
      `${PERMISSION_SELECT} GROUP BY p.id ORDER BY p.name`,
    );
  }

  createPermission(dto: PermissionDto) {
    return this.write(async (em) => {
      const [p] = await em.query<IdRow[]>(
        `INSERT INTO permissions (name, description) VALUES ($1, $2) RETURNING id`,
        [dto.name, dto.description ?? null],
      );
      await em.query(
        `INSERT INTO permission_actions (permission_id, name) SELECT $1, unnest($2::text[])`,
        [p.id, dto.actions],
      );
      return this.getPermission(em, p.id);
    });
  }

  updatePermission(permissionId: string, dto: PermissionDto) {
    return this.write(async (em) => {
      const [rows] = await em.query<Affected<IdRow>>(
        `UPDATE permissions SET name = $2, description = $3, updated_at = now()
         WHERE id = $1 RETURNING id`,
        [permissionId, dto.name, dto.description ?? null],
      );
      if (rows.length === 0) throw notFound();

      // Remove actions that are not in the new list:
      //  - granted explicitly (grant_actions) → RESTRICT → 23503 → 409;
      //  - granted via all_actions → no grant_actions rows → removed without conflict.
      await em.query(
        `DELETE FROM permission_actions
         WHERE permission_id = $1 AND name <> ALL($2::text[])`,
        [permissionId, dto.actions],
      );
      await em.query(
        `INSERT INTO permission_actions (permission_id, name)
         SELECT $1, unnest($2::text[])
         ON CONFLICT (permission_id, name) DO NOTHING`,
        [permissionId, dto.actions],
      );
      return this.getPermission(em, permissionId);
    });
  }

  deletePermission(permissionId: string) {
    return this.write(async (em) => {
      const [{ used }] = await em.query<{ used: boolean }[]>(
        `SELECT EXISTS (SELECT 1 FROM grants WHERE permission_id = $1) AS used`,
        [permissionId],
      );
      if (used) throw conflict();
      const [, deleted] = await em.query<Affected<unknown>>(
        `DELETE FROM permissions WHERE id = $1`,
        [permissionId],
      );
      if (deleted === 0) throw notFound();
    });
  }

  // ===== Grants =====

  listGrants() {
    return this.dataSource.query<GrantRow[]>(
      `${GRANT_SELECT} GROUP BY g.id ORDER BY g.created_at`,
    );
  }

  createGrant(dto: GrantDto) {
    return this.write(async (em) => {
      const actions = dto.actions ?? [];
      // Empty or missing actions → all_actions = true (spec)
      // (role, permission) pair already exists → UNIQUE → 409
      const [g] = await em.query<IdRow[]>(
        `INSERT INTO grants (role_id, permission_id, all_actions)
         VALUES ($1, $2, $3) RETURNING id`,
        [dto.roleId, dto.permissionId, actions.length === 0],
      );
      await this.setGrantActions(em, g.id, dto.permissionId, actions);
      return this.getGrant(em, g.id);
    });
  }

  updateGrant(grantId: string, dto: GrantDto) {
    return this.write(async (em) => {
      const actions = dto.actions ?? [];
      const [rows] = await em.query<Affected<IdRow>>(
        `UPDATE grants SET role_id = $2, permission_id = $3, all_actions = $4, updated_at = now()
         WHERE id = $1 RETURNING id`,
        [grantId, dto.roleId, dto.permissionId, actions.length === 0],
      );
      if (rows.length === 0) throw notFound();
      await this.setGrantActions(em, grantId, dto.permissionId, actions);
      return this.getGrant(em, grantId);
    });
  }

  deleteGrant(grantId: string) {
    return this.write(async (em) => {
      const [, deleted] = await em.query<Affected<unknown>>(
        `DELETE FROM grants WHERE id = $1`,
        [grantId],
      );
      if (deleted === 0) throw notFound();
    });
  }

  // ===== User roles =====

  async getUserRoles(userId: string): Promise<string[]> {
    await this.assertUserExists(this.dataSource.manager, userId);
    const rows = await this.dataSource.query<{ roleId: string }[]>(
      `SELECT role_id AS "roleId" FROM user_roles WHERE user_id = $1`,
      [userId],
    );
    return rows.map((r) => r.roleId);
  }

  setUserRoles(userId: string, roleIds: string[]) {
    return this.write(async (em) => {
      await this.assertUserExists(em, userId);
      await em.query(`DELETE FROM user_roles WHERE user_id = $1`, [userId]);
      if (roleIds.length > 0) {
        await em.query(
          `INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::uuid[])`,
          [userId, roleIds],
        );
      }
      return roleIds;
    });
  }

  /**
   * Invariant: at least one ACTIVE user has rbac@manage.
   * Public so that user deletion / blocking (stage 4) can call it
   * inside its own transaction. Such a transaction must call lockPolicy()
   * (policy-version.ts) as its first statement, or concurrent callers can
   * all pass this check and leave 0 managers.
   */
  async assertManagerExists(em: EntityManager): Promise<void> {
    if ((await countActiveManagers(em)) === 0) throw conflict();
  }

  // ===== Internal =====

  /** Every RBAC change goes through this wrapper */
  private write<T>(work: (em: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (em) => {
      // First statement: new version + row lock → concurrent admin writes queue up here
      await bumpPolicyVersion(em);
      const result = await work(em);
      await this.assertManagerExists(em); // throw → whole transaction rolls back
      return result;
    });
  }

  /** Rewrites a grant's action list by action names */
  private async setGrantActions(
    em: EntityManager,
    grantId: string,
    permissionId: string,
    actions: string[],
  ) {
    await em.query(`DELETE FROM grant_actions WHERE grant_id = $1`, [grantId]);
    if (actions.length === 0) return;

    const inserted = await em.query<unknown[]>(
      `INSERT INTO grant_actions (grant_id, permission_action_id)
       SELECT $1, id FROM permission_actions
       WHERE permission_id = $2 AND name = ANY($3::text[])
       RETURNING permission_action_id`,
      [grantId, permissionId, actions],
    );
    // Fewer rows inserted → the list contains an action this permission doesn't have
    if (inserted.length !== actions.length) {
      throw new AppException('bad_request', 400);
    }
  }

  private async getPermission(
    em: EntityManager,
    id: string,
  ): Promise<PermissionRow> {
    const [row] = await em.query<PermissionRow[]>(
      `${PERMISSION_SELECT} WHERE p.id = $1 GROUP BY p.id`,
      [id],
    );
    return row;
  }

  private async getGrant(em: EntityManager, id: string): Promise<GrantRow> {
    const [row] = await em.query<GrantRow[]>(
      `${GRANT_SELECT} WHERE g.id = $1 GROUP BY g.id`,
      [id],
    );
    return row;
  }

  private async assertUserExists(em: EntityManager, userId: string) {
    const [{ found }] = await em.query<{ found: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM users WHERE id = $1) AS found`,
      [userId],
    );
    if (!found) throw notFound();
  }
}
