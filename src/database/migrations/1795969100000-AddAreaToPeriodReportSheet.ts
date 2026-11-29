import { MigrationInterface, QueryRunner, TableColumn, TableForeignKey, TableIndex } from 'typeorm';

export class AddAreaToPeriodReportSheet1795969100000 implements MigrationInterface {
	name = 'AddAreaToPeriodReportSheet1795969100000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = 'period_report_sheet';
		if (!(await queryRunner.hasTable(table))) return;

		const hasArea = await queryRunner.hasColumn(table, 'areaId');
		if (!hasArea) {
			await queryRunner.addColumn(
				table,
				new TableColumn({ name: 'areaId', type: 'integer', isNullable: true }),
			);
			// FK best-effort; sqlite table recreation is complex, so skip explicit FK on sqlite if fails
			try {
				await queryRunner.createForeignKey(
					table,
					new TableForeignKey({
						columnNames: ['areaId'],
						referencedTableName: 'area',
						referencedColumnNames: ['id'],
						onDelete: 'SET NULL',
					}),
				);
			} catch {
				/* ignore for sqlite compatibility */
			}
		}

		// Replace old unique index (course,period,year) with (course,period,year,area)
		try {
			await queryRunner.dropIndex(table, 'IDX_period_report_sheet_course_period_year');
		} catch {
			/* ignore */
		}
		try {
			await queryRunner.createIndex(
				table,
				new TableIndex({
					name: 'IDX_period_report_sheet_course_period_year_area',
					columnNames: ['courseId', 'periodId', 'year', 'areaId'],
					isUnique: true,
				}),
			);
		} catch {
			/* ignore */
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = 'period_report_sheet';
		if (!(await queryRunner.hasTable(table))) return;
		try { await queryRunner.dropIndex(table, 'IDX_period_report_sheet_course_period_year_area'); } catch {}
		try {
			await queryRunner.createIndex(
				table,
				new TableIndex({
					name: 'IDX_period_report_sheet_course_period_year',
					columnNames: ['courseId', 'periodId', 'year'],
					isUnique: true,
				}),
			);
		} catch {}
		// keep areaId column to avoid destructive sqlite rebuild
	}
}