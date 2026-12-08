import { MigrationInterface, QueryRunner } from 'typeorm';

export class ClassSamples1793000600000 implements MigrationInterface {
  name = 'ClassSamples1793000600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "class_samples" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "student_id" uuid NOT NULL, "text" text NOT NULL, "written_on" date NOT NULL, "note" character varying(200), "metrics" jsonb, "added_by" bigint NOT NULL, "removed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_af239427d4e42a0e48c51979f1f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_class_samples_student" ON "class_samples" ("student_id", "written_on") `,
    );
    await queryRunner.query(
      `ALTER TABLE "class_samples" ADD CONSTRAINT "FK_9454e102b1058fbc888b507212a" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "class_samples" DROP CONSTRAINT "FK_9454e102b1058fbc888b507212a"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_class_samples_student"`);
    await queryRunner.query(`DROP TABLE "class_samples"`);
  }
}
