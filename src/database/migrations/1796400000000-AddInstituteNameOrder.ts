import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Orden en que se muestran juntos nombre y apellido.
 * El valor por defecto conserva el comportamiento previo (apellido y nombre).
 */
export class AddInstituteNameOrder1796400000000 implements MigrationInterface {
  name = 'AddInstituteNameOrder1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const tabla = await queryRunner.getTable('institute');
    if (!tabla) return;
    if (tabla.columns.some((columna) => columna.name === 'nameOrder')) return;

    await queryRunner.query(
      `ALTER TABLE "institute" ADD COLUMN "nameOrder" varchar NOT NULL DEFAULT 'lastName-first'`,
    );
    await queryRunner.query(
      `UPDATE "institute" SET "nameOrder" = 'lastName-first' WHERE "nameOrder" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const esPostgres = queryRunner.connection.options.type === 'postgres';
    if (esPostgres) {
      await queryRunner.query(`ALTER TABLE "institute" DROP COLUMN IF EXISTS "nameOrder"`);
      return;
    }
    const tabla = await queryRunner.getTable('institute');
    if (tabla?.columns.some((columna) => columna.name === 'nameOrder')) {
      try {
        await queryRunner.query(`ALTER TABLE "institute" DROP COLUMN "nameOrder"`);
      } catch {
        // SQLite antiguo no soporta DROP COLUMN; el despliegue no revierte datos.
      }
    }
  }
}
