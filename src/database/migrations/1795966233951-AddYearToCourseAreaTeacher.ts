import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddYearToCourseAreaTeacher1795966233951 implements MigrationInterface {
	name = 'AddYearToCourseAreaTeacher1795966233951';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('course_area_teacher');
		if (!table) return;

		if (!table.findColumnByName('year')) {
			await queryRunner.addColumn(
				'course_area_teacher',
				new TableColumn({
					name: 'year',
					type: 'integer',
					isNullable: true,
				}),
			);
		}

		const driver = queryRunner.connection.options.type;
		if (driver === 'postgres') {
			await queryRunner.query(`
				UPDATE "course_area_teacher"
				SET "year" = CAST(EXTRACT(YEAR FROM "createdAt") AS INTEGER)
				WHERE "year" IS NULL AND "createdAt" IS NOT NULL
			`);
		} else {
			// SQLite (and other SQL engines supporting strftime)
			await queryRunner.query(`
				UPDATE "course_area_teacher"
				SET "year" = CAST(strftime('%Y', "createdAt") AS INTEGER)
				WHERE "year" IS NULL AND "createdAt" IS NOT NULL
			`);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('course_area_teacher');
		if (table?.findColumnByName('year')) {
			await queryRunner.dropColumn('course_area_teacher', 'year');
		}
	}
}
