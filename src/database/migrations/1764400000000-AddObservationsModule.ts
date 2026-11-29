import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddObservationsModule1764400000000 implements MigrationInterface {
	name = 'AddObservationsModule1764400000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const timestamp = isPostgres ? 'now()' : "(datetime('now'))";
		const dateType = isPostgres ? 'timestamp' : 'datetime';
		const serial = isPostgres ? 'SERIAL' : 'integer PRIMARY KEY AUTOINCREMENT';

		await queryRunner.query(`
			CREATE TABLE IF NOT EXISTS "observaciones" (
				"id" ${serial} NOT NULL,
				"fecha" varchar(10) NOT NULL,
				"texto" text NOT NULL,
				"accionesPedagogicas" text,
				"seguimiento" text,
				"resultadoObtenido" text,
				"estado" varchar(20) NOT NULL DEFAULT 'Abierto'
					CHECK ("estado" IN ('Abierto', 'Seguimiento', 'Cerrado')),
				"estudianteId" integer NOT NULL,
				"cursoId" integer NOT NULL,
				"areaId" integer,
				"autorId" integer,
				"createdAt" ${dateType} NOT NULL DEFAULT ${timestamp},
				"updatedAt" ${dateType} NOT NULL DEFAULT ${timestamp},
				CONSTRAINT "FK_observaciones_estudiante" FOREIGN KEY ("estudianteId")
					REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
				CONSTRAINT "FK_observaciones_curso" FOREIGN KEY ("cursoId")
					REFERENCES "course" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
				CONSTRAINT "FK_observaciones_area" FOREIGN KEY ("areaId")
					REFERENCES "area" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
				CONSTRAINT "FK_observaciones_autor" FOREIGN KEY ("autorId")
					REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
			)
		`);

		await queryRunner.query(`
			CREATE TABLE IF NOT EXISTS "observaciones_descargos" (
				"id" ${serial} NOT NULL,
				"observacionId" integer NOT NULL,
				"texto" text,
				"compromisos" text,
				"fechaRespuesta" varchar(10),
				"respondedById" integer,
				"createdAt" ${dateType} NOT NULL DEFAULT ${timestamp},
				"updatedAt" ${dateType} NOT NULL DEFAULT ${timestamp},
				CONSTRAINT "UQ_observaciones_descargos_observacion" UNIQUE ("observacionId"),
				CONSTRAINT "FK_observaciones_descargos_observacion" FOREIGN KEY ("observacionId")
					REFERENCES "observaciones" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
				CONSTRAINT "FK_observaciones_descargos_responded_by" FOREIGN KEY ("respondedById")
					REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
			)
		`);

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_observaciones_fecha" ON "observaciones" ("fecha")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_observaciones_estado" ON "observaciones" ("estado")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_observaciones_estudiante" ON "observaciones" ("estudianteId")`,
		);
		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_observaciones_curso" ON "observaciones" ("cursoId")`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP TABLE IF EXISTS "observaciones_descargos"`);
		await queryRunner.query(`DROP TABLE IF EXISTS "observaciones"`);
	}
}
