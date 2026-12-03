import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentUpdatedAt1796400000000 implements MigrationInterface {
  name = 'PaymentUpdatedAt1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "updatedAt" TIMESTAMP NOT NULL DEFAULT now()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payment" DROP COLUMN "updatedAt"`);
  }
}
