import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * Plan 03: estado de matrícula por estudiante-curso-año.
 * Todo registro con active = false se migra como RETIRADO; DESERTOR y EGRESADO
 * se marcan explícitamente desde la administración.
 */
export class AddEnrollmentStatus1796200000000 implements MigrationInterface {
	name = 'AddEnrollmentStatus1796200000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		if (!(await queryRunner.hasTable('user_to_course'))) return;
		if (await queryRunner.hasColumn('user_to_course', 'enrollmentStatus')) return;

		await queryRunner.addColumn(
			'user_to_course',
			new TableColumn({
				name: 'enrollmentStatus',
				type: 'varchar',
				length: '20',
				isNullable: false,
				default: "'MATRICULADO'",
			}),
		);

		const isPostgres = queryRunner.connection.options.type === 'postgres';
		await queryRunner.query(
			`UPDATE "user_to_course" SET "enrollmentStatus" = 'RETIRADO' WHERE "active" = ${isPostgres ? 'false' : '0'}`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		if (await queryRunner.hasColumn('user_to_course', 'enrollmentStatus')) {
			await queryRunner.dropColumn('user_to_course', 'enrollmentStatus');
		}
	}
}
