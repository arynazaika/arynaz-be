import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPasswordChangedSessionReason1797901200000 implements MigrationInterface {
  name = 'AddPasswordChangedSessionReason1797901200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "session_revoked_reason" ADD VALUE 'password_changed'`,
    );
  }

  /** Postgres cannot drop an enum value, so the type is rebuilt without it */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "session_revoked_reason" RENAME TO "session_revoked_reason_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "session_revoked_reason" AS ENUM ('logout', 'token_reuse')`,
    );
    // The sessions stay revoked (revoked_at), only the reason is lost
    await queryRunner.query(`
      ALTER TABLE "user_sessions"
        ALTER COLUMN "revoked_reason" TYPE "session_revoked_reason"
        USING nullif("revoked_reason"::text, 'password_changed')::"session_revoked_reason"`);
    await queryRunner.query(`DROP TYPE "session_revoked_reason_old"`);
  }
}
