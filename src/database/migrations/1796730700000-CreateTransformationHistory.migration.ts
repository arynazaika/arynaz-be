import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTransformationHistory1796730700000 implements MigrationInterface {
  name = 'CreateTransformationHistory1796730700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "transformation_history" (
        "id"             uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"        uuid           NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "kind"           text           NOT NULL CHECK ("kind" IN ('text', 'image')),
        "from_format"    text           NOT NULL,
        "to_format"      text           NOT NULL,
        "output_bytes"   int            NOT NULL,
        "storage_key"    text           NULL,
        "storage_status" text           NOT NULL DEFAULT 'none'
                                        CHECK ("storage_status" IN ('none', 'pending', 'stored', 'failed', 'expired')),
        "created_at"     timestamptz(3) NOT NULL DEFAULT now()
      )`);

    await queryRunner.query(
      `CREATE INDEX "transformation_history_user_created_idx"
         ON "transformation_history" ("user_id", "created_at" DESC, "id" DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "transformation_history"`);
  }
}
