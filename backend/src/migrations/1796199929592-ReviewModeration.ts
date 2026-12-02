import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReviewModeration1796199929592 implements MigrationInterface {
  name = 'ReviewModeration1796199929592';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "review" ADD "status" character varying(16) NOT NULL DEFAULT 'APPROVED'`,
    );
    await queryRunner.query(
      `ALTER TABLE "review" ADD "moderationReason" character varying(160)`,
    );
    await queryRunner.query(`ALTER TABLE "review" ADD "toxicity" real`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "review" DROP COLUMN "toxicity"`);
    await queryRunner.query(
      `ALTER TABLE "review" DROP COLUMN "moderationReason"`,
    );
    await queryRunner.query(`ALTER TABLE "review" DROP COLUMN "status"`);
  }
}
