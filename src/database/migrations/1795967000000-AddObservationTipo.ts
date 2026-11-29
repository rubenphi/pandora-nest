import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddObservationTipo1795967000000 implements MigrationInterface {
	name = 'AddObservationTipo1795967000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('observaciones');
		const existeColumna = table?.columns.some((columna) => columna.name === 'tipo');

		if (!existeColumna) {
			await queryRunner.query(
				`ALTER TABLE "observaciones" ADD COLUMN "tipo" varchar(20) NOT NULL DEFAULT 'Convivencia'`,
			);
		}

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_observaciones_tipo" ON "observaciones" ("tipo")`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_observaciones_tipo"`);

		const table = await queryRunner.getTable('observaciones');
		const existeColumna = table?.columns.some((columna) => columna.name === 'tipo');

		if (existeColumna) {
			await queryRunner.query(
				`ALTER TABLE "observaciones" DROP COLUMN "tipo"`,
			);
		}
	}
}
