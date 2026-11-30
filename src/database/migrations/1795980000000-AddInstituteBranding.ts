import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Plan 25: identidad institucional local (brandingConfig) y auditoría de cambios.
 * La columna es nullable: sin configuración se aplican los valores por defecto.
 */
export class AddInstituteBranding1795980000000 implements MigrationInterface {
  name = 'AddInstituteBranding1795980000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const esPostgres = queryRunner.connection.options.type === 'postgres';
    const tipoFecha = esPostgres ? 'timestamptz' : 'datetime';

    const tabla = await queryRunner.getTable('institute');
    const tiene = (nombre: string) =>
      Boolean(tabla?.columns.some((columna) => columna.name === nombre));

    if (!tiene('brandingConfig')) {
      await queryRunner.query(
        `ALTER TABLE "institute" ADD COLUMN "brandingConfig" text`,
      );
    }

    const idColumna = esPostgres
      ? 'SERIAL PRIMARY KEY'
      : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    const fechaPorDefecto = esPostgres ? 'now()' : "(datetime('now'))";

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "branding_audit" (
        "id" ${idColumna},
        "action" varchar NOT NULL,
        "actorId" INTEGER,
        "actorRole" varchar,
        "instituteId" INTEGER,
        "result" varchar,
        "detail" text,
        "createdAt" ${tipoFecha} NOT NULL DEFAULT ${fechaPorDefecto}
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_branding_audit_instituteId" ON "branding_audit" ("instituteId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_branding_audit_instituteId"`,
    );
    await queryRunner.dropTable('branding_audit', true);

    const tabla = await queryRunner.getTable('institute');
    if (tabla?.columns.some((columna) => columna.name === 'brandingConfig')) {
      try {
        await queryRunner.query(
          `ALTER TABLE "institute" DROP COLUMN "brandingConfig"`,
        );
      } catch {
        // SQLite antiguo no soporta DROP COLUMN; el despliegue no revierte datos.
      }
    }
  }
}
