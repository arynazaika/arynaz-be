import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRbac1795612986964 implements MigrationInterface {
  name = 'CreateRbac1795612986964';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "roles" (
        "id"          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        "name"        text        NOT NULL UNIQUE,
        "description" text        NULL CHECK (char_length("description") <= 500),
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now()
      )`);

    await queryRunner.query(`
      CREATE TABLE "permissions" (
        "id"          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        "name"        text        NOT NULL UNIQUE,
        "description" text        NULL CHECK (char_length("description") <= 500),
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now()
      )`);

    await queryRunner.query(`
      CREATE TABLE "permission_actions" (
        "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "permission_id" uuid NOT NULL REFERENCES "permissions"("id") ON DELETE CASCADE,
        "name"          text NOT NULL,
        UNIQUE ("permission_id", "name")
      )`);

    await queryRunner.query(`
      CREATE TABLE "grants" (
        "id"            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        "role_id"       uuid        NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
        "permission_id" uuid        NOT NULL REFERENCES "permissions"("id") ON DELETE CASCADE,
        "all_actions"   boolean     NOT NULL DEFAULT false,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("role_id", "permission_id")
      )`);

    await queryRunner.query(`
      CREATE TABLE "grant_actions" (
        "grant_id"             uuid NOT NULL REFERENCES "grants"("id") ON DELETE CASCADE,
        "permission_action_id" uuid NOT NULL REFERENCES "permission_actions"("id") ON DELETE RESTRICT,
        PRIMARY KEY ("grant_id", "permission_action_id")
      )`);

    await queryRunner.query(`
      CREATE TABLE "user_roles" (
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE RESTRICT,
        PRIMARY KEY ("user_id", "role_id")
      )`);

    await queryRunner.query(`
      CREATE TABLE "rbac_policy_state" (
        "id"         integer     PRIMARY KEY CHECK ("id" = 1),
        "version"    bigint      NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `INSERT INTO "rbac_policy_state" ("id", "version") VALUES (1, 0)`,
    );

    await queryRunner.query(
      `CREATE INDEX "idx_user_roles_role" ON "user_roles" ("role_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_grants_permission" ON "grants" ("permission_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_grant_actions_action" ON "grant_actions" ("permission_action_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "rbac_policy_state"`);
    await queryRunner.query(`DROP TABLE "user_roles"`);
    await queryRunner.query(`DROP TABLE "grant_actions"`);
    await queryRunner.query(`DROP TABLE "grants"`);
    await queryRunner.query(`DROP TABLE "permission_actions"`);
    await queryRunner.query(`DROP TABLE "permissions"`);
    await queryRunner.query(`DROP TABLE "roles"`);
  }
}
