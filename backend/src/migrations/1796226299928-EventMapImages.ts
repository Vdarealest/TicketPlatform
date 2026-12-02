import { MigrationInterface, QueryRunner } from 'typeorm';

export class EventMapImages1796226299928 implements MigrationInterface {
  name = 'EventMapImages1796226299928';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "event" ADD "mapImages" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "event" DROP COLUMN "mapImages"`);
  }
}
