import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentRefundInfo1796500000000 implements MigrationInterface {
  name = 'PaymentRefundInfo1796500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundNotifiedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundTokenHash" character varying(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundBankBin" character varying(10)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundAccountNo" character varying(30)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundAccountName" character varying(60)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment" ADD "refundInfoAt" TIMESTAMP`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const c of [
      'refundInfoAt',
      'refundAccountName',
      'refundAccountNo',
      'refundBankBin',
      'refundTokenHash',
      'refundNotifiedAt',
    ]) {
      await queryRunner.query(`ALTER TABLE "payment" DROP COLUMN "${c}"`);
    }
  }
}
