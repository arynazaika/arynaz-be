import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserSessions1797897600000 implements MigrationInterface {
  name = 'CreateUserSessions1797897600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "session_revoked_reason" AS ENUM ('logout', 'token_reuse')`,
    );
    await queryRunner.query(`
      CREATE TABLE "user_sessions" (
        "id"                  uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"             uuid                   NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "current_jti"         uuid                   NOT NULL,
        "previous_jti"        uuid                   NULL,
        "rotated_at"          timestamptz            NULL,
        "expires_at"          timestamptz            NOT NULL,
        "absolute_expires_at" timestamptz            NOT NULL,
        "revoked_at"          timestamptz            NULL,
        "revoked_reason"      "session_revoked_reason" NULL,
        "created_at"          timestamptz            NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX "idx_user_sessions_user" ON "user_sessions" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_user_sessions_expires" ON "user_sessions" ("expires_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "user_sessions"`);
    await queryRunner.query(`DROP TYPE "session_revoked_reason"`);
  }
}
