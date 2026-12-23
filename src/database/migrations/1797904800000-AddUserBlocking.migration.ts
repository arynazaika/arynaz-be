import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserBlocking1797904800000 implements MigrationInterface {
  name = 'AddUserBlocking1797904800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "session_revoked_reason" ADD VALUE 'user_blocked'`,
    );

    // The catalog is seeded only into empty RBAC tables, so an existing
    // database gets users@block here. In a new one this inserts nothing.
    await queryRunner.query(`
      INSERT INTO permission_actions (permission_id, name)
      SELECT id, 'block' FROM permissions WHERE name = 'users'
      ON CONFLICT (permission_id, name) DO NOTHING`);
    await this.bumpPolicyVersion(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Explicit grants of the action restrict its deletion
    await queryRunner.query(`
      DELETE FROM grant_actions ga USING permission_actions pa, permissions p
       WHERE ga.permission_action_id = pa.id AND pa.permission_id = p.id
         AND p.name = 'users' AND pa.name = 'block'`);
    await queryRunner.query(`
      DELETE FROM permission_actions pa USING permissions p
       WHERE pa.permission_id = p.id
         AND p.name = 'users' AND pa.name = 'block'`);
    await this.bumpPolicyVersion(queryRunner);

    // Postgres cannot drop an enum value, so the type is rebuilt without it
    await queryRunner.query(
      `ALTER TYPE "session_revoked_reason" RENAME TO "session_revoked_reason_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "session_revoked_reason" AS ENUM ('logout', 'token_reuse', 'password_changed')`,
    );
    // The sessions stay revoked (revoked_at), only the reason is lost
    await queryRunner.query(`
      ALTER TABLE "user_sessions"
        ALTER COLUMN "revoked_reason" TYPE "session_revoked_reason"
        USING nullif("revoked_reason"::text, 'user_blocked')::"session_revoked_reason"`);
    await queryRunner.query(`DROP TYPE "session_revoked_reason_old"`);
  }

  /** Running instances reload their permission snapshot on the next request */
  private async bumpPolicyVersion(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE rbac_policy_state SET version = version + 1, updated_at = now() WHERE id = 1`,
    );
  }
}
