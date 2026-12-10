import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The spec limits the default `user` role to users@read, users@update and
 * users@delete. Reverts GrantUserTransformations1796730800000, which also
 * gave it transformations@convert/history/download.
 */
export class RevokeUserTransformations1796900013000 implements MigrationInterface {
  name = 'RevokeUserTransformations1796900013000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // grant_actions rows go with the grant (ON DELETE CASCADE)
    await queryRunner.query(`
      DELETE FROM grants g USING roles r, permissions p
       WHERE g.role_id = r.id AND g.permission_id = p.id
         AND r.name = 'user' AND p.name = 'transformations'`);
    await this.bumpPolicyVersion(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO grants (role_id, permission_id)
      SELECT r.id, p.id FROM roles r, permissions p
       WHERE r.name = 'user' AND p.name = 'transformations'
      ON CONFLICT (role_id, permission_id) DO NOTHING`);

    await queryRunner.query(`
      INSERT INTO grant_actions (grant_id, permission_action_id)
      SELECT g.id, pa.id
        FROM grants g
        JOIN roles r ON r.id = g.role_id
        JOIN permissions p ON p.id = g.permission_id
        JOIN permission_actions pa ON pa.permission_id = p.id
       WHERE r.name = 'user' AND p.name = 'transformations'
         AND pa.name IN ('convert', 'history', 'download')
      ON CONFLICT DO NOTHING`);
    await this.bumpPolicyVersion(queryRunner);
  }

  /** Running instances reload their permission snapshot on the next request */
  private async bumpPolicyVersion(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE rbac_policy_state SET version = version + 1, updated_at = now() WHERE id = 1`,
    );
  }
}
