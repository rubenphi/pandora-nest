import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `question.points` permite notas fraccionarias (ej. 2.5).
 *
 * La entidad declara `type: 'float'`, pero la columna ya existente en PostgreSQL
 * (Neon) se creó como `integer`, y cambiar solo la entidad NO modifica una
 * columna ya creada (`synchronize` está desactivado en producción). Sin esta
 * migración, cualquier INSERT con 2.5 falla con:
 *   `invalid input syntax for type integer: "2.5"`
 *
 * En SQLite no hace falta reconstruir la tabla: la afinidad INTEGER de SQLite
 * almacena 2.5 como REAL sin pérdida, así que la migración es un no-op allí.
 */
export class ChangeQuestionPointsToDouble1796950000000
	implements MigrationInterface
{
	name = 'ChangeQuestionPointsToDouble1796950000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		if (queryRunner.connection.options.type !== 'postgres') {
			return;
		}

		const rows: Array<{ data_type: string }> = await queryRunner.query(
			`SELECT data_type FROM information_schema.columns
			 WHERE table_schema = 'public'
			   AND table_name = 'question'
			   AND column_name = 'points'`,
		);
		if (rows.length === 0) {
			return;
		}

		const dataType = String(rows[0].data_type || '').toLowerCase();
		const yaEsDecimal = [
			'double precision',
			'real',
			'numeric',
			'decimal',
		].includes(dataType);
		if (yaEsDecimal) {
			return;
		}

		await queryRunner.query(
			`ALTER TABLE "question"
			 ALTER COLUMN "points" TYPE double precision
			 USING "points"::double precision`,
		);
	}

	public async down(): Promise<void> {
		// No se revierte: volver a integer truncaría las notas fraccionarias ya guardadas.
	}
}
