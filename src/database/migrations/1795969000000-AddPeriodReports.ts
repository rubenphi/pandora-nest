import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

/**
 * Plan 02: informes por periodo, planilla interna/snapshot, bloqueo y auditoría.
 */
export class AddPeriodReports1795969000000 implements MigrationInterface {
	name = 'AddPeriodReports1795969000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const type = queryRunner.connection.options.type;
		const isPostgres = type === 'postgres';
		const dt = isPostgres ? 'timestamptz' : 'datetime';
		const int = 'integer';
		const float = isPostgres ? 'double precision' : 'float';

		const has = async (name: string) => queryRunner.hasTable(name);

		if (!(await has('period_deadline'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_deadline',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'instituteId', type: int, isNullable: false },
						{ name: 'periodId', type: int, isNullable: false },
						{ name: 'year', type: int, isNullable: false },
						{ name: 'deadlineAt', type: dt, isNullable: false },
						{ name: 'createdById', type: int, isNullable: true },
						{ name: 'updatedById', type: int, isNullable: true },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
						{ name: 'updatedAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
					foreignKeys: [
						{ columnNames: ['instituteId'], referencedTableName: 'institute', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['periodId'], referencedTableName: 'period', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['createdById'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
						{ columnNames: ['updatedById'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
					],
				}),
			);
			await queryRunner.createIndex(
				'period_deadline',
				new TableIndex({ name: 'IDX_period_deadline_inst_period_year', columnNames: ['instituteId', 'periodId', 'year'], isUnique: true }),
			);
		}

		if (!(await has('period_report_sheet'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_report_sheet',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'instituteId', type: int, isNullable: false },
						{ name: 'courseId', type: int, isNullable: false },
						{ name: 'periodId', type: int, isNullable: false },
						{ name: 'year', type: int, isNullable: false },
						{ name: 'status', type: 'varchar', length: '40', default: "'SUBMITTED'" },
						{ name: 'submittedAt', type: dt, isNullable: true },
						{ name: 'submittedById', type: int, isNullable: true },
						{ name: 'lockedAt', type: dt, isNullable: true },
						{ name: 'lockReason', type: 'varchar', length: '80', isNullable: true },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
						{ name: 'updatedAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
					foreignKeys: [
						{ columnNames: ['instituteId'], referencedTableName: 'institute', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['courseId'], referencedTableName: 'course', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['periodId'], referencedTableName: 'period', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['submittedById'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
					],
				}),
			);
			await queryRunner.createIndex(
				'period_report_sheet',
				new TableIndex({ name: 'IDX_period_report_sheet_course_period_year', columnNames: ['courseId', 'periodId', 'year'], isUnique: true }),
			);
		}

		if (!(await has('period_report_sheet_student'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_report_sheet_student',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'sheetId', type: int, isNullable: false },
						{ name: 'studentId', type: int, isNullable: false },
						{ name: 'reportedAverage', type: float, isNullable: true },
						{ name: 'sourceAverage', type: float, isNullable: true },
						{ name: 'editedByCoordinator', type: isPostgres ? 'boolean' : 'boolean', default: isPostgres ? 'false' : '0' },
						{ name: 'coordinatorEditedById', type: int, isNullable: true },
						{ name: 'coordinatorEditedAt', type: dt, isNullable: true },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
						{ name: 'updatedAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
					foreignKeys: [
						{ columnNames: ['sheetId'], referencedTableName: 'period_report_sheet', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['studentId'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['coordinatorEditedById'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
					],
				}),
			);
			await queryRunner.createIndex(
				'period_report_sheet_student',
				new TableIndex({ name: 'IDX_period_report_sheet_student_sheet_student', columnNames: ['sheetId', 'studentId'], isUnique: true }),
			);
		}

		if (!(await has('period_official_report'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_official_report',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'instituteId', type: int, isNullable: false },
						{ name: 'courseId', type: int, isNullable: false },
						{ name: 'periodId', type: int, isNullable: false },
						{ name: 'year', type: int, isNullable: false },
						{ name: 'studentId', type: int, isNullable: false },
						{ name: 'status', type: 'varchar', length: '30', default: "'GENERATED'" },
						{ name: 'generatedAt', type: dt, isNullable: true },
						{ name: 'generatedById', type: int, isNullable: true },
						{ name: 'filePath', type: 'varchar', length: '500', isNullable: false },
						{ name: 'fileName', type: 'varchar', length: '255', isNullable: false },
						{ name: 'sourceSheetId', type: int, isNullable: true },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
						{ name: 'updatedAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
					foreignKeys: [
						{ columnNames: ['instituteId'], referencedTableName: 'institute', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['courseId'], referencedTableName: 'course', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['periodId'], referencedTableName: 'period', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['studentId'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
						{ columnNames: ['generatedById'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
						{ columnNames: ['sourceSheetId'], referencedTableName: 'period_report_sheet', referencedColumnNames: ['id'], onDelete: 'SET NULL' },
					],
				}),
			);
			await queryRunner.createIndex(
				'period_official_report',
				new TableIndex({ name: 'IDX_period_official_report_student_course_period_year', columnNames: ['studentId', 'courseId', 'periodId', 'year'], isUnique: true }),
			);
		}

		if (!(await has('period_report_audit'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_report_audit',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'action', type: 'varchar', length: '80', isNullable: false },
						{ name: 'actorId', type: int, isNullable: true },
						{ name: 'actorRole', type: 'varchar', length: '40', isNullable: true },
						{ name: 'instituteId', type: int, isNullable: true },
						{ name: 'courseId', type: int, isNullable: true },
						{ name: 'periodId', type: int, isNullable: true },
						{ name: 'year', type: int, isNullable: true },
						{ name: 'studentId', type: int, isNullable: true },
						{ name: 'targetId', type: 'varchar', length: '120', isNullable: true },
						{ name: 'result', type: 'varchar', length: '40', isNullable: true },
						{ name: 'detail', type: 'text', isNullable: true },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
				}),
			);
		}

		if (!(await has('period_report_unlock_grant'))) {
			await queryRunner.createTable(
				new Table({
					name: 'period_report_unlock_grant',
					columns: [
						{ name: 'id', type: int, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
						{ name: 'userId', type: int, isNullable: false },
						{ name: 'instituteId', type: int, isNullable: false },
						{ name: 'courseId', type: int, isNullable: false },
						{ name: 'periodId', type: int, isNullable: false },
						{ name: 'year', type: int, isNullable: false },
						{ name: 'targetId', type: 'varchar', length: '180', isNullable: false },
						{ name: 'expiresAt', type: dt, isNullable: false },
						{ name: 'active', type: isPostgres ? 'boolean' : 'boolean', default: isPostgres ? 'true' : '1' },
						{ name: 'createdAt', type: dt, default: isPostgres ? 'now()' : "(datetime('now'))" },
					],
					foreignKeys: [
						{ columnNames: ['userId'], referencedTableName: 'user', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
					],
				}),
			);
			await queryRunner.createIndex(
				'period_report_unlock_grant',
				new TableIndex({ name: 'IDX_period_report_unlock_target_user', columnNames: ['userId', 'targetId', 'active'] }),
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		for (const table of [
			'period_report_unlock_grant',
			'period_report_audit',
			'period_official_report',
			'period_report_sheet_student',
			'period_report_sheet',
			'period_deadline',
		]) {
			if (await queryRunner.hasTable(table)) {
				await queryRunner.dropTable(table, true);
			}
		}
	}
}
