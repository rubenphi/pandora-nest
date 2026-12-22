import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPerformanceIndexes1797200000000
	implements MigrationInterface
{
	name = 'AddPerformanceIndexes1797200000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		if (await queryRunner.hasTable('lesson')) {
			await queryRunner.query(
				`CREATE INDEX IF NOT EXISTS "IDX_lesson_lookup" ON "lesson" ("instituteId", "courseId", "areaId", "periodId", "year", "exist")`,
			);
		}
		if (await queryRunner.hasTable('user_to_course')) {
			await queryRunner.query(
				`CREATE INDEX IF NOT EXISTS "IDX_user_to_course_user_active" ON "user_to_course" ("userId", "active")`,
			);
		}
		if (await queryRunner.hasTable('course_area_teacher')) {
			await queryRunner.query(
				`CREATE INDEX IF NOT EXISTS "IDX_course_area_teacher_teacher_active" ON "course_area_teacher" ("teacherId", "active")`,
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`DROP INDEX IF EXISTS "IDX_course_area_teacher_teacher_active"`,
		);
		await queryRunner.query(
			`DROP INDEX IF EXISTS "IDX_user_to_course_user_active"`,
		);
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_lesson_lookup"`);
	}
}
