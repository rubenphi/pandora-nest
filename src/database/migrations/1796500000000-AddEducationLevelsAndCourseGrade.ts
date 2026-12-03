import { MigrationInterface, QueryRunner, TableForeignKey } from 'typeorm';

type SeedLevel = {
	code: string;
	name: string;
	order: number;
	grades: Array<{
		code: string;
		name: string;
		order: number;
		isMandatory?: boolean;
		grantsBachelorDegree?: boolean;
		grantsNormalistaDegree?: boolean;
	}>;
};

/**
 * Agrega catálogo de niveles/grados académicos (Ley 115 / Decreto 1075) y
 * vincula cada curso a un grado académico. El campo es obligatorio para que
 * documentos oficiales puedan referirse al grado y no al nombre del curso.
 */
export class AddEducationLevelsAndCourseGrade1796500000000
	implements MigrationInterface
{
	name = 'AddEducationLevelsAndCourseGrade1796500000000';

	private readonly levels: SeedLevel[] = [
		{
			code: 'PRE',
			name: 'Preescolar',
			order: 1,
			grades: [
				{ code: 'PREJARDIN', name: 'Prejardín', order: 1 },
				{ code: 'JARDIN', name: 'Jardín', order: 2 },
				{ code: 'TRANSICION', name: 'Transición', order: 3, isMandatory: true },
			],
		},
		{
			code: 'BPRIM',
			name: 'Básica Primaria',
			order: 2,
			grades: [
				{ code: 'G1', name: '1°', order: 1 },
				{ code: 'G2', name: '2°', order: 2 },
				{ code: 'G3', name: '3°', order: 3 },
				{ code: 'G4', name: '4°', order: 4 },
				{ code: 'G5', name: '5°', order: 5 },
			],
		},
		{
			code: 'BSEC',
			name: 'Básica Secundaria',
			order: 3,
			grades: [
				{ code: 'G6', name: '6°', order: 6 },
				{ code: 'G7', name: '7°', order: 7 },
				{ code: 'G8', name: '8°', order: 8 },
				{ code: 'G9', name: '9°', order: 9 },
			],
		},
		{
			code: 'MEDIA',
			name: 'Media',
			order: 4,
			grades: [
				{ code: 'G10', name: '10°', order: 10 },
				{
					code: 'G11',
					name: '11°',
					order: 11,
					grantsBachelorDegree: true,
				},
			],
		},
		{
			code: 'PFC',
			name: 'Formación Complementaria Normalista',
			order: 5,
			grades: [
				{ code: 'G12', name: '12°', order: 12 },
				{
					code: 'G13',
					name: '13°',
					order: 13,
					grantsNormalistaDegree: true,
				},
			],
		},
	];

	private readonly courseGradeByName: Record<string, string> = {
		'401': 'G4',
		'501': 'G5',
		'601': 'G6',
		'602': 'G6',
		'701': 'G7',
		'702': 'G7',
		'801': 'G8',
		'802': 'G8',
		'901': 'G9',
		'902': 'G9',
		'1001': 'G10',
		'1101': 'G11',
	};

	private bool(value: boolean | undefined, isPostgres: boolean): string {
		const boolValue = value === true;
		if (isPostgres) return boolValue ? 'TRUE' : 'FALSE';
		return boolValue ? '1' : '0';
	}

	private async getGradeIdByCode(
		queryRunner: QueryRunner,
		code: string,
	): Promise<number | null> {
		const rows = await queryRunner.query(
			`SELECT "id" FROM "education_grade_level" WHERE "code" = '${code}' LIMIT 1`,
		);
		if (!rows?.length) return null;
		return Number(rows[0].id ?? rows[0].ID);
	}

	private async getLevelIdByCode(
		queryRunner: QueryRunner,
		code: string,
	): Promise<number | null> {
		const rows = await queryRunner.query(
			`SELECT "id" FROM "education_level" WHERE "code" = '${code}' LIMIT 1`,
		);
		if (!rows?.length) return null;
		return Number(rows[0].id ?? rows[0].ID);
	}

	private inferGradeCodeFromCourseName(name: string): string | null {
		const normalized = String(name || '').trim();
		if (!normalized) return null;
		const match = normalized.match(/^(\d{1,2})/);
		if (!match) return null;
		const grade = Number(match[1]);
		if (!Number.isInteger(grade) || grade < 1 || grade > 13) return null;
		return `G${grade}`;
	}

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const now = isPostgres ? 'now()' : "(datetime('now'))";
		const dateType = isPostgres ? 'timestamptz' : 'datetime';
		const boolType = isPostgres ? 'BOOLEAN' : 'INTEGER';
		const idColumn = isPostgres
			? 'SERIAL PRIMARY KEY'
			: 'INTEGER PRIMARY KEY AUTOINCREMENT';

		if (!(await queryRunner.hasTable('education_level'))) {
			await queryRunner.query(`
				CREATE TABLE "education_level" (
					"id" ${idColumn},
					"code" varchar NOT NULL UNIQUE,
					"name" varchar NOT NULL,
					"order" INTEGER NOT NULL,
					"exist" ${boolType} NOT NULL DEFAULT ${this.bool(true, isPostgres)},
					"createdAt" ${dateType} NOT NULL DEFAULT ${now},
					"updatedAt" ${dateType} NOT NULL DEFAULT ${now}
				)
			`);
		}

		if (!(await queryRunner.hasTable('education_grade_level'))) {
			await queryRunner.query(`
				CREATE TABLE "education_grade_level" (
					"id" ${idColumn},
					"code" varchar NOT NULL UNIQUE,
					"name" varchar NOT NULL,
					"order" INTEGER NOT NULL,
					"educationLevelId" INTEGER NOT NULL,
					"isMandatory" ${boolType} NOT NULL DEFAULT ${this.bool(false, isPostgres)},
					"grantsBachelorDegree" ${boolType} NOT NULL DEFAULT ${this.bool(false, isPostgres)},
					"grantsNormalistaDegree" ${boolType} NOT NULL DEFAULT ${this.bool(false, isPostgres)},
					"exist" ${boolType} NOT NULL DEFAULT ${this.bool(true, isPostgres)},
					"createdAt" ${dateType} NOT NULL DEFAULT ${now},
					"updatedAt" ${dateType} NOT NULL DEFAULT ${now},
					CONSTRAINT "FK_education_grade_level_level" FOREIGN KEY ("educationLevelId")
						REFERENCES "education_level"("id") ON DELETE RESTRICT ON UPDATE CASCADE
				)
			`);
		}

		for (const level of this.levels) {
			let levelId = await this.getLevelIdByCode(queryRunner, level.code);
			if (!levelId) {
				await queryRunner.query(`
					INSERT INTO "education_level" ("code", "name", "order", "exist", "createdAt", "updatedAt")
					VALUES ('${level.code}', '${level.name.replace(/'/g, "''")}', ${level.order}, ${this.bool(true, isPostgres)}, ${now}, ${now})
				`);
				levelId = await this.getLevelIdByCode(queryRunner, level.code);
			}
			if (!levelId) continue;

			for (const grade of level.grades) {
				const gradeId = await this.getGradeIdByCode(queryRunner, grade.code);
				if (gradeId) continue;
				await queryRunner.query(`
					INSERT INTO "education_grade_level" (
						"code", "name", "order", "educationLevelId",
						"isMandatory", "grantsBachelorDegree", "grantsNormalistaDegree",
						"exist", "createdAt", "updatedAt"
					) VALUES (
						'${grade.code}', '${grade.name.replace(/'/g, "''")}', ${grade.order}, ${levelId},
						${this.bool(grade.isMandatory, isPostgres)},
						${this.bool(grade.grantsBachelorDegree, isPostgres)},
						${this.bool(grade.grantsNormalistaDegree, isPostgres)},
						${this.bool(true, isPostgres)}, ${now}, ${now}
					)
				`);
			}
		}

		const courseTable = await queryRunner.getTable('course');
		if (!courseTable) return;

		const fallbackGradeId = await this.getGradeIdByCode(queryRunner, 'G1');
		if (!fallbackGradeId) {
			throw new Error('No se pudo sembrar el catálogo de grados académicos');
		}

		if (!courseTable.findColumnByName('educationGradeLevelId')) {
			// NOT NULL + DEFAULT permite agregar la columna en SQLite sin reconstruir tabla.
			await queryRunner.query(
				`ALTER TABLE "course" ADD COLUMN "educationGradeLevelId" INTEGER NOT NULL DEFAULT ${fallbackGradeId}`,
			);
		}

		for (const [courseName, gradeCode] of Object.entries(this.courseGradeByName)) {
			const gradeId = await this.getGradeIdByCode(queryRunner, gradeCode);
			if (!gradeId) continue;
			await queryRunner.query(
				`UPDATE "course" SET "educationGradeLevelId" = ${gradeId} WHERE "name" = '${courseName.replace(/'/g, "''")}'`,
			);
		}

		const courses = await queryRunner.query(
			`SELECT "id", "name", "educationGradeLevelId" FROM "course"`,
		);
		for (const course of courses || []) {
			const currentId = Number(course.educationGradeLevelId ?? course.educationgradelevelid);
			if (Number.isFinite(currentId) && currentId > 0 && currentId !== fallbackGradeId) {
				continue;
			}
			const inferredCode = this.inferGradeCodeFromCourseName(course.name);
			if (!inferredCode) continue;
			const inferredId = await this.getGradeIdByCode(queryRunner, inferredCode);
			if (!inferredId) continue;
			await queryRunner.query(
				`UPDATE "course" SET "educationGradeLevelId" = ${inferredId} WHERE "id" = ${Number(course.id)}`,
			);
		}

		const updatedCourseTable = await queryRunner.getTable('course');
		const hasFk = updatedCourseTable?.foreignKeys.some((fk) =>
			fk.columnNames.includes('educationGradeLevelId'),
		);
		if (!hasFk) {
			try {
				await queryRunner.createForeignKey(
					'course',
					new TableForeignKey({
						name: 'FK_course_education_grade_level',
						columnNames: ['educationGradeLevelId'],
						referencedTableName: 'education_grade_level',
						referencedColumnNames: ['id'],
						onDelete: 'RESTRICT',
						onUpdate: 'CASCADE',
					}),
				);
			} catch {
				// SQLite puede no soportar agregar FK por ALTER TABLE; la entidad/ORM lo exige.
			}
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const courseTable = await queryRunner.getTable('course');
		if (courseTable?.findColumnByName('educationGradeLevelId')) {
			const fk = courseTable.foreignKeys.find(
				(item) =>
					item.name === 'FK_course_education_grade_level' ||
					item.columnNames.includes('educationGradeLevelId'),
			);
			if (fk) {
				try {
					await queryRunner.dropForeignKey('course', fk);
				} catch {
					/* sqlite */
				}
			}
			try {
				await queryRunner.dropColumn('course', 'educationGradeLevelId');
			} catch {
				// SQLite antiguo no soporta DROP COLUMN.
			}
		}

		try {
			await queryRunner.dropTable('education_grade_level', true);
		} catch {
			/* sqlite */
		}
		try {
			await queryRunner.dropTable('education_level', true);
		} catch {
			/* sqlite */
		}
	}
}
