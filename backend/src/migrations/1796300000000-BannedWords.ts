import { MigrationInterface, QueryRunner } from 'typeorm';

export class BannedWords1796300000000 implements MigrationInterface {
  name = 'BannedWords1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "banned_word" ("id" SERIAL NOT NULL, "term" character varying(80) NOT NULL, "severity" character varying(10) NOT NULL DEFAULT 'flag', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_banned_word_term" UNIQUE ("term"), CONSTRAINT "PK_banned_word_id" PRIMARY KEY ("id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "banned_word"`);
  }
}
