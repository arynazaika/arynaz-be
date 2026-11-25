import { EntityManager, QueryFailedError } from 'typeorm';

export const isUniqueViolation = (e: unknown): boolean =>
  e instanceof QueryFailedError &&
  (e.driverError as { code?: string } | undefined)?.code === '23505';

export function assignDefaultRole(
  em: EntityManager,
  userId: string,
): Promise<void> {
  void em; // both used in Stage 3, see below
  void userId;
  return Promise.resolve();

  // STAGE 3: uncomment once the RBAC migration (roles, user_roles,
  // rbac_policy_state) exists. Before that these tables are missing, the
  // INSERT would fail and roll back the whole registration with a 500.
  //
  // await em.query(
  //   `INSERT INTO user_roles (user_id, role_id)
  //    SELECT $1, id FROM roles WHERE name = 'user' ON CONFLICT DO NOTHING`,
  //   [userId],
  // );
  // await em.query(
  //   `UPDATE rbac_policy_state SET version = version + 1, updated_at = now() WHERE id = 1`,
  // );
}
