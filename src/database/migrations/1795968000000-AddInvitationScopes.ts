import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Plan 22: alcances, propiedad y auditoría de los códigos de autorización.
 * No hay datos legados que conservar: los códigos actuales se eliminan.
 */
export class AddInvitationScopes1795968000000 implements MigrationInterface {
	name = 'AddInvitationScopes1795968000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const esPostgres = queryRunner.connection.options.type === 'postgres';
		const tipoFecha = esPostgres ? 'timestamptz' : 'datetime';

		await queryRunner.query(`DELETE FROM "invitation"`);

		const tabla = await queryRunner.getTable('invitation');
		const tiene = (nombre: string) =>
			Boolean(tabla?.columns.some((columna) => columna.name === nombre));

		if (!tiene('scope')) {
			await queryRunner.query(
				`ALTER TABLE "invitation" ADD COLUMN "scope" varchar(40) NOT NULL DEFAULT 'student_registration'`,
			);
		}
		if (!tiene('createdById')) {
			await queryRunner.query(
				`ALTER TABLE "invitation" ADD COLUMN "createdById" INTEGER NOT NULL DEFAULT 0`,
			);
		}
		if (!tiene('usedAt')) {
			await queryRunner.query(
				`ALTER TABLE "invitation" ADD COLUMN "usedAt" ${tipoFecha}`,
			);
		}
		if (!tiene('targetId')) {
			await queryRunner.query(
				`ALTER TABLE "invitation" ADD COLUMN "targetId" varchar(255)`,
			);
		}

		const idColumna = esPostgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
		const fechaPorDefecto = esPostgres ? 'now()' : "datetime('now')";

		await queryRunner.query(`
			CREATE TABLE IF NOT EXISTS "invitation_audit" (
				"id" ${idColumna},
				"action" varchar NOT NULL,
				"code" varchar,
				"scope" varchar NOT NULL,
				"actorId" INTEGER,
				"actorRole" varchar,
				"ownerId" INTEGER,
				"instituteId" INTEGER,
				"targetId" varchar,
				"result" varchar,
				"detail" varchar,
				"createdAt" ${tipoFecha} NOT NULL DEFAULT ${esPostgres ? fechaPorDefecto : `(${fechaPorDefecto})`}
			)
		`);

		await queryRunner.query(`
			CREATE TABLE IF NOT EXISTS "fixed_order_grant" (
				"id" ${idColumna},
				"grantId" varchar NOT NULL UNIQUE,
				"userId" INTEGER NOT NULL,
				"quizId" varchar NOT NULL,
				"expiresAt" ${tipoFecha} NOT NULL,
				"createdAt" ${tipoFecha} NOT NULL DEFAULT ${esPostgres ? fechaPorDefecto : `(${fechaPorDefecto})`}
			)
		`);

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_invitation_scope" ON "invitation" ("scope")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_invitation_createdById" ON "invitation" ("createdById")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_invitation_audit_createdAt" ON "invitation_audit" ("createdAt")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_fixed_order_grant_grantId" ON "fixed_order_grant" ("grantId")`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_fixed_order_grant_grantId"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_invitation_audit_createdAt"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_invitation_createdById"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_invitation_scope"`);

		await queryRunner.dropTable('fixed_order_grant', true);
		await queryRunner.dropTable('invitation_audit', true);

		const tabla = await queryRunner.getTable('invitation');
		for (const columna of ['targetId', 'usedAt', 'createdById', 'scope']) {
			if (tabla?.columns.some((column) => column.name === columna)) {
				try {
					await queryRunner.query(
						`ALTER TABLE "invitation" DROP COLUMN "${columna}"`,
					);
				} catch {
					// SQLite antiguo no soporta DROP COLUMN; el despliegue no revierte datos.
				}
			}
		}
	}
}
