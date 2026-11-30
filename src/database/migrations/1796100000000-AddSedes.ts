import {
	MigrationInterface,
	QueryRunner,
	TableColumn,
	TableForeignKey,
} from 'typeorm';

/**
 * Incorpora las sedes por instituto y vincula los cursos existentes con la
 * sede "Principal" del instituto 1 (código DANE 173870000521).
 */
export class AddSedes1796100000000 implements MigrationInterface {
	name = 'AddSedes1796100000000';

	private readonly nombrePrincipal = 'Principal';
	private readonly danePrincipal = '173870000521';
	private readonly institutoPrincipal = 1;

	private async obtenerSedePrincipalId(
		queryRunner: QueryRunner,
	): Promise<number | null> {
		const filas = await queryRunner.query(
			`SELECT "id" FROM "sede" WHERE "name" = '${this.nombrePrincipal}' AND "instituteId" = ${this.institutoPrincipal} ORDER BY "id" ASC LIMIT 1`,
		);
		if (!filas?.length) return null;
		return Number(filas[0].id ?? filas[0].ID);
	}

	public async up(queryRunner: QueryRunner): Promise<void> {
		const esPostgres = queryRunner.connection.options.type === 'postgres';
		const tipoFecha = esPostgres ? 'timestamptz' : 'datetime';
		const ahora = esPostgres ? 'now()' : "(datetime('now'))";
		const idColumna = esPostgres
			? 'SERIAL PRIMARY KEY'
			: 'INTEGER PRIMARY KEY AUTOINCREMENT';
		const tipoBooleano = esPostgres ? 'BOOLEAN' : 'INTEGER';

		if (!(await queryRunner.hasTable('sede'))) {
			await queryRunner.query(`
				CREATE TABLE "sede" (
					"id" ${idColumna},
					"name" varchar NOT NULL,
					"daneCode" varchar(12) NOT NULL,
					"instituteId" INTEGER NOT NULL,
					"exist" ${tipoBooleano} NOT NULL,
					"createdAt" ${tipoFecha} NOT NULL DEFAULT ${ahora},
					"updatedAt" ${tipoFecha} NOT NULL DEFAULT ${ahora},
					CONSTRAINT "FK_sede_institute" FOREIGN KEY ("instituteId")
						REFERENCES "institute"("id") ON DELETE CASCADE
				)
			`);
		}

		const tablaCurso = await queryRunner.getTable('course');
		if (!tablaCurso) return;

		if (!tablaCurso.findColumnByName('sedeId')) {
			await queryRunner.query(
				`ALTER TABLE "course" ADD COLUMN "sedeId" INTEGER`,
			);
		}

		let sedeId = await this.obtenerSedePrincipalId(queryRunner);
		if (!sedeId) {
			await queryRunner.query(`
				INSERT INTO "sede" ("name", "daneCode", "instituteId", "exist", "createdAt", "updatedAt")
				VALUES ('${this.nombrePrincipal}', '${this.danePrincipal}', ${this.institutoPrincipal}, ${esPostgres ? 'TRUE' : '1'}, ${ahora}, ${ahora})
			`);
			sedeId = await this.obtenerSedePrincipalId(queryRunner);
		}
		if (!sedeId) {
			throw new Error('No se pudo crear la sede "Principal"');
		}

		await queryRunner.query(
			`UPDATE "course" SET "sedeId" = ${sedeId} WHERE "sedeId" IS NULL`,
		);

		const tablaCursoActualizada = await queryRunner.getTable('course');
		const tieneFk = tablaCursoActualizada?.foreignKeys.some((fk) =>
			fk.columnNames.includes('sedeId'),
		);
		if (!tieneFk) {
			try {
				await queryRunner.createForeignKey(
					'course',
					new TableForeignKey({
						name: 'FK_course_sede',
						columnNames: ['sedeId'],
						referencedTableName: 'sede',
						referencedColumnNames: ['id'],
						onDelete: 'RESTRICT',
						onUpdate: 'CASCADE',
					}),
				);
			} catch {
				// En sqlite la recreación de tabla puede no ser soportada.
			}
		}

		try {
			await queryRunner.changeColumn(
				'course',
				new TableColumn({ name: 'sedeId', type: 'integer', isNullable: true }),
				new TableColumn({
					name: 'sedeId',
					type: 'integer',
					isNullable: false,
				}),
			);
		} catch {
			// En sqlite antiguo no se puede alterar la restricción; la entidad
			// ya exige la sede y el backfill dejó todos los cursos asignados.
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const tablaCurso = await queryRunner.getTable('course');
		if (tablaCurso?.findColumnByName('sedeId')) {
			const fkSede = tablaCurso.foreignKeys.find(
				(fk) =>
					fk.name === 'FK_course_sede' || fk.columnNames.includes('sedeId'),
			);
			if (fkSede) {
				try {
					await queryRunner.dropForeignKey('course', fkSede);
				} catch {
					/* sqlite */
				}
			}

			try {
				await queryRunner.changeColumn(
					'course',
					new TableColumn({
						name: 'sedeId',
						type: 'integer',
						isNullable: false,
					}),
					new TableColumn({
						name: 'sedeId',
						type: 'integer',
						isNullable: true,
					}),
				);
			} catch {
				/* sqlite */
			}

			try {
				await queryRunner.dropColumn('course', 'sedeId');
			} catch {
				// SQLite antiguo no soporta DROP COLUMN.
			}
		}

		try {
			await queryRunner.dropTable('sede', true);
		} catch {
			// En sqlite la tabla puede seguir referenciada; el despliegue no revierte datos.
		}
	}
}
