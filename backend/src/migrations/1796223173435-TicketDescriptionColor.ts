import { MigrationInterface, QueryRunner } from 'typeorm';

export class TicketDescriptionColor1796223173435 implements MigrationInterface {
  name = 'TicketDescriptionColor1796223173435';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ticket" ADD "description" text`);
    await queryRunner.query(
      `ALTER TABLE "ticket" ADD "color" character varying(9)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ticket" DROP COLUMN "color"`);
    await queryRunner.query(`ALTER TABLE "ticket" DROP COLUMN "description"`);
  }
}
