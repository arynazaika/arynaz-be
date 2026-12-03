import { MigrationInterface, QueryRunner } from 'typeorm';

export class UsersProfiles1796220502150 implements MigrationInterface {
  name = 'UsersProfiles1796220502150';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "storage_cleanup_jobs" (
      "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "storage_key"  text NOT NULL,
      "created_at"   timestamptz NOT NULL DEFAULT now()
    )`);

    await queryRunner.query(`
      CREATE TABLE "account_deletion_jobs" (
        "id"          char(32)    PRIMARY KEY,
        "user_id"     uuid        NOT NULL UNIQUE REFERENCES "users"("id"),
        "status"      text        NOT NULL DEFAULT 'deleting'
                                  CHECK ("status" IN ('deleting', 'deleted')),
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "finished_at" timestamptz NULL
      )`);

    await queryRunner.query(`
      CREATE TABLE "email_change_challenges" (
        "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"         uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "new_email"       text NOT NULL,
        "method"          challenge_method NOT NULL,
        "secret_hash"     text NOT NULL,
        "attempts"        int  NOT NULL DEFAULT 0,
        "expires_at"      timestamptz NOT NULL,
        "created_at"      timestamptz NOT NULL DEFAULT now(),
        "consumed_at"     timestamptz NULL,
        "consumed_reason" challenge_consumed_reason NULL
      )`);

    await queryRunner.query(
      `CREATE INDEX "email_change_challenges_user_idx" ON "email_change_challenges" ("user_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "created_at" TYPE timestamptz(3)`,
    );
    await queryRunner.query(
      `CREATE INDEX "users_created_id_idx" ON "users" ("created_at" DESC, "id" DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "users_created_id_idx"`);
    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "created_at" TYPE timestamptz`,
    );
    await queryRunner.query(`DROP TABLE "email_change_challenges"`);
    await queryRunner.query(`DROP TABLE "account_deletion_jobs"`);
    await queryRunner.query(`DROP TABLE "storage_cleanup_jobs"`);
  }
}
