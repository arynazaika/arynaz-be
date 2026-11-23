import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddChallenges1795190698285 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE challenge_method AS ENUM ('otp', 'magic_link')`,
    );
    await queryRunner.query(`CREATE TYPE challenge_consumed_reason AS ENUM
      ('confirmed', 'replaced', 'attempts_exhausted', 'user_inactive')`);

    for (const table of ['registration_challenges', 'login_challenges']) {
      await queryRunner.query(`
        CREATE TABLE ${table} (
          id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          method          challenge_method NOT NULL,
          secret_hash     text NOT NULL,
          attempts        int  NOT NULL DEFAULT 0,
          expires_at      timestamptz NOT NULL,
          created_at      timestamptz NOT NULL DEFAULT now(),
          consumed_at     timestamptz NULL,
          consumed_reason challenge_consumed_reason NULL
        )`);
      await queryRunner.query(
        `CREATE INDEX ${table}_user_idx ON ${table} (user_id)`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE login_challenges`);
    await queryRunner.query(`DROP TABLE registration_challenges`);
    await queryRunner.query(`DROP TYPE challenge_consumed_reason`);
    await queryRunner.query(`DROP TYPE challenge_method`);
  }
}
