import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddSurveyVisibilityAndOwnership1796900000000
	implements MigrationInterface
{
	name = 'AddSurveyVisibilityAndOwnership1796900000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const templatesTable = await queryRunner.getTable('survey_templates');
		let addedVisibility = false;

		if (templatesTable) {
			if (!templatesTable.findColumnByName('visibility')) {
				await queryRunner.addColumn(
					'survey_templates',
					new TableColumn({
						name: 'visibility',
						type: 'varchar',
						length: '24',
						default: "'private'",
						isNullable: false,
					}),
				);
				addedVisibility = true;
			}

			if (!templatesTable.findColumnByName('allowCollaboratorsEdit')) {
				await queryRunner.addColumn(
					'survey_templates',
					new TableColumn({
						name: 'allowCollaboratorsEdit',
						type: 'boolean',
						default: false,
						isNullable: false,
					}),
				);
			}

			if (!templatesTable.findColumnByName('createdById')) {
				await queryRunner.addColumn(
					'survey_templates',
					new TableColumn({
						name: 'createdById',
						type: 'int',
						isNullable: true,
					}),
				);
			}

			if (!templatesTable.findColumnByName('createdByName')) {
				await queryRunner.addColumn(
					'survey_templates',
					new TableColumn({
						name: 'createdByName',
						type: 'varchar',
						length: '120',
						isNullable: true,
					}),
				);
			}

			if (!templatesTable.findColumnByName('instituteId')) {
				await queryRunner.addColumn(
					'survey_templates',
					new TableColumn({
						name: 'instituteId',
						type: 'int',
						isNullable: true,
					}),
				);
			}

			if (addedVisibility) {
				await queryRunner.query(
					`UPDATE "survey_templates" SET "visibility" = 'institutional', "updatedAt" = CURRENT_TIMESTAMP WHERE "slug" IN ('student-survey', 'parent-survey') OR "createdById" IS NULL`,
				);
			}
		}

		const sessionsTable = await queryRunner.getTable('survey_sessions');
		if (sessionsTable) {
			if (!sessionsTable.findColumnByName('createdById')) {
				await queryRunner.addColumn(
					'survey_sessions',
					new TableColumn({
						name: 'createdById',
						type: 'int',
						isNullable: true,
					}),
				);
			}

			if (!sessionsTable.findColumnByName('instituteId')) {
				await queryRunner.addColumn(
					'survey_sessions',
					new TableColumn({
						name: 'instituteId',
						type: 'int',
						isNullable: true,
					}),
				);
			}
		}
	}

	public async down(_queryRunner: QueryRunner): Promise<void> {}
}
