import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

/**
 * Plan 23: intensidad horaria semanal (IHS) por curso, asignatura y año lectivo.
 */
export class AddCourseAreaWeeklyHours1795970000000 implements MigrationInterface {
	name = 'AddCourseAreaWeeklyHours1795970000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const dt = isPostgres ? 'timestamptz' : 'datetime';

		if (await queryRunner.hasTable('course_area_weekly_hours')) return;

		await queryRunner.createTable(
			new Table({
				name: 'course_area_weekly_hours',
				columns: [
					{ name: 'id', type: 'integer', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
					{ name: 'courseId', type: 'integer', isNullable: false },
					{ name: 'areaId', type: 'integer', isNullable: false },
					{ name: 'year', type: 'integer', isNullable: false },
					{ name: 'weeklyHours', type: 'integer', isNullable: false },
					{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					{ name: 'updatedAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
				],
				foreignKeys: [
					{ columnNames: ['courseId'], referencedTableName: 'course', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
					{ columnNames: ['areaId'], referencedTableName: 'area', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
				],
			}),
		);
		await queryRunner.createIndex(
			'course_area_weekly_hours',
			new TableIndex({
				name: 'UQ_course_area_weekly_hours',
				columnNames: ['courseId', 'areaId', 'year'],
				isUnique: true,
			}),
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		if (await queryRunner.hasTable('course_area_weekly_hours')) {
			await queryRunner.dropTable('course_area_weekly_hours');
		}
	}
}
