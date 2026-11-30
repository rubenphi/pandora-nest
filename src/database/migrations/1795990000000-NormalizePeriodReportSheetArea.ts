import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from 'typeorm';

/**
 * Las planillas creadas antes del soporte por asignatura tienen areaId = NULL.
 * Se eliminan porque no son utilizables y hacen que el informe marque falsas
 * asignaturas faltantes. Los informes oficiales no se tocan.
 */
export class NormalizePeriodReportSheetArea1795990000000 implements MigrationInterface {
	name = 'NormalizePeriodReportSheetArea1795990000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = 'period_report_sheet';
		if (!(await queryRunner.hasTable(table))) return;

		await queryRunner.query(
			`DELETE FROM "period_report_sheet_student" WHERE "sheetId" IN (SELECT "id" FROM "${table}" WHERE "areaId" IS NULL)`,
		);
		await queryRunner.query(`DELETE FROM "${table}" WHERE "areaId" IS NULL`);

		try {
			await queryRunner.changeColumn(
				table,
				'areaId',
				new TableColumn({ name: 'areaId', type: 'integer', isNullable: false }),
			);
		} catch {
			// En sqlite la recreación de tabla puede no ser soportada por el driver.
		}

		try {
			await queryRunner.dropIndex(table, 'IDX_period_report_sheet_course_period_year');
		} catch {
			/* índice anterior ya eliminado */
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
			/* el índice ya existe */
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = 'period_report_sheet';
		if (!(await queryRunner.hasTable(table))) return;
		try {
			await queryRunner.changeColumn(
				table,
				'areaId',
				new TableColumn({ name: 'areaId', type: 'integer', isNullable: true }),
			);
		} catch {
			/* sqlite */
		}
	}
}
