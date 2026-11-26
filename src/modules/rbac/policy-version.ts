import { EntityManager } from 'typeorm';

// Call INSIDE a transaction that modifies RBAC tables
export async function bumpPolicyVersion(em: EntityManager): Promise<void> {
  await em.query(
    `UPDATE rbac_policy_state SET version = version + 1, updated_at = now() WHERE id = 1`,
  );
}
