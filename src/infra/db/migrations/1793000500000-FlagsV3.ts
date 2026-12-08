import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ТЗ v3 «Два флага» (27.11.2026) and the decisions of 01.12.2026:
 * - `flags.kind` gets POSSIBLE_AI, `flags.status` gets CONFIRMED (CHECKs rewritten by hand —
 *   TypeORM does not diff CHECK expressions);
 * - `presentations` — the marks of the No report table;
 * - `reports.input_stats` — the Mini App's typing counters;
 * - `staff_names` — the Telegram name of a teacher detected from a group admin title.
 */
export class FlagsV31793000500000 implements MigrationInterface {
  name = 'FlagsV31793000500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "flags" DROP CONSTRAINT "chk_flags_kind"`);
    await queryRunner.query(
      `ALTER TABLE "flags" ADD CONSTRAINT "chk_flags_kind" CHECK ("kind" IN ('POSSIBLE_AI', 'STYLE_MISMATCH', 'TOO_POLISHED', 'PCT_JUMP', 'GENERIC_RETELLING', 'REPEATED_RETELLING', 'FORWARDED', 'SPOT_CHECK_FAILED', 'NORM_MISSED_WEEK', 'NO_NEW_WORDS'))`,
    );
    await queryRunner.query(`ALTER TABLE "flags" DROP CONSTRAINT "chk_flags_status"`);
    await queryRunner.query(
      `ALTER TABLE "flags" ADD CONSTRAINT "chk_flags_status" CHECK ("status" IN ('NEW', 'REVIEWED', 'CONFIRMED', 'DISMISSED'))`,
    );
    await queryRunner.query(
      `CREATE TABLE "presentations" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "student_id" uuid NOT NULL, "week_start" date, "assigned_on" date, "done_on" date, "marked_by" bigint NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_3f481051bbd7ae196d0ffa5a644" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_presentations_student" ON "presentations" ("student_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "presentations" ADD CONSTRAINT "FK_95aa2cdab853f9dff3dc9187abf" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE TABLE "staff_names" ("telegram_user_id" bigint NOT NULL, "name" character varying(120) NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_ed34be704419c9bfd5063a34565" PRIMARY KEY ("telegram_user_id"))`,
    );
    await queryRunner.query(`ALTER TABLE "reports" ADD "input_stats" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "reports" DROP COLUMN "input_stats"`);
    await queryRunner.query(`DROP TABLE "staff_names"`);
    await queryRunner.query(
      `ALTER TABLE "presentations" DROP CONSTRAINT "FK_95aa2cdab853f9dff3dc9187abf"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_presentations_student"`);
    await queryRunner.query(`DROP TABLE "presentations"`);
    // The new status and kind do not exist before this migration: the cards go back to what
    // the old schema can hold (a confirmed card was "reviewed"; Possible AI cards are dropped).
    await queryRunner.query(
      `UPDATE "flags" SET "status" = 'REVIEWED' WHERE "status" = 'CONFIRMED'`,
    );
    await queryRunner.query(`DELETE FROM "flags" WHERE "kind" = 'POSSIBLE_AI'`);
    await queryRunner.query(`ALTER TABLE "flags" DROP CONSTRAINT "chk_flags_status"`);
    await queryRunner.query(
      `ALTER TABLE "flags" ADD CONSTRAINT "chk_flags_status" CHECK ("status" IN ('NEW', 'REVIEWED', 'DISMISSED'))`,
    );
    await queryRunner.query(`ALTER TABLE "flags" DROP CONSTRAINT "chk_flags_kind"`);
    await queryRunner.query(
      `ALTER TABLE "flags" ADD CONSTRAINT "chk_flags_kind" CHECK ("kind" IN ('STYLE_MISMATCH', 'TOO_POLISHED', 'PCT_JUMP', 'GENERIC_RETELLING', 'REPEATED_RETELLING', 'FORWARDED', 'SPOT_CHECK_FAILED', 'NORM_MISSED_WEEK', 'NO_NEW_WORDS'))`,
    );
  }
}
