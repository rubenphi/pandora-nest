import { MigrationInterface, QueryRunner } from 'typeorm';
import { DEFAULT_DOCUMENT_TYPE } from '../../common/vars/document-types';

/**
 * Incorpora el número y tipo de documento de identidad al usuario.
 *
 * Los datos históricos no tenían este campo: el número de documento era el
 * código del usuario y el tipo siempre era TI. Se normaliza toda la tabla en
 * una sola pasada; el administrador ajustará después los roles que requieran
 * otro tipo de documento.
 */
export class AddUserDocument1796000000000 implements MigrationInterface {
	name = 'AddUserDocument1796000000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('user');
		if (!table) return;

		const esPostgres = queryRunner.connection.options.type === 'postgres';
		const addIfNotExists = esPostgres ? 'ADD COLUMN IF NOT EXISTS' : 'ADD COLUMN';

		if (!table.findColumnByName('document')) {
			await queryRunner.query(
				`ALTER TABLE "user" ${addIfNotExists} "document" varchar`,
			);
		}
		if (!table.findColumnByName('documentType')) {
			await queryRunner.query(
				`ALTER TABLE "user" ${addIfNotExists} "documentType" varchar NOT NULL DEFAULT '${DEFAULT_DOCUMENT_TYPE}'`,
			);
		}

		await queryRunner.query(`UPDATE "user" SET "document" = "code"`);
		await queryRunner.query(
			`UPDATE "user" SET "documentType" = '${DEFAULT_DOCUMENT_TYPE}'`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('user');
		if (!table) return;

		const esPostgres = queryRunner.connection.options.type === 'postgres';
		const dropIfExists = esPostgres ? 'DROP COLUMN IF EXISTS' : 'DROP COLUMN';

		try {
			await queryRunner.query(`ALTER TABLE "user" ${dropIfExists} "documentType"`);
		} catch {
			// SQLite antiguo sin soporte para DROP COLUMN.
		}
		try {
			await queryRunner.query(`ALTER TABLE "user" ${dropIfExists} "document"`);
		} catch {
			// SQLite antiguo sin soporte para DROP COLUMN.
		}
	}
}
