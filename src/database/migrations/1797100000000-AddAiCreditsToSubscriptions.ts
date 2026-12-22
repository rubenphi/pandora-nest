import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddAiCreditsToSubscriptions1797100000000
	implements MigrationInterface
{
	name = 'AddAiCreditsToSubscriptions1797100000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const dateType = isPostgres ? 'timestamp' : 'datetime';
		const table = await queryRunner.getTable('institute_subscriptions');
		if (!table) return;

		if (!table.findColumnByName('aiCreditsOverride')) {
			await queryRunner.addColumn(
				'institute_subscriptions',
				new TableColumn({
					name: 'aiCreditsOverride',
					type: 'integer',
					isNullable: true,
				}),
			);
		}
		if (!table.findColumnByName('aiCreditsUsed')) {
			await queryRunner.addColumn(
				'institute_subscriptions',
				new TableColumn({
					name: 'aiCreditsUsed',
					type: 'integer',
					default: 0,
					isNullable: false,
				}),
			);
		}
		if (!table.findColumnByName('aiCreditsResetAt')) {
			await queryRunner.addColumn(
				'institute_subscriptions',
				new TableColumn({
					name: 'aiCreditsResetAt',
					type: dateType,
					isNullable: true,
				}),
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('institute_subscriptions');
		if (!table) return;
		if (table.findColumnByName('aiCreditsResetAt')) {
			await queryRunner.dropColumn('institute_subscriptions', 'aiCreditsResetAt');
		}
		if (table.findColumnByName('aiCreditsUsed')) {
			await queryRunner.dropColumn('institute_subscriptions', 'aiCreditsUsed');
		}
		if (table.findColumnByName('aiCreditsOverride')) {
			await queryRunner.dropColumn('institute_subscriptions', 'aiCreditsOverride');
		}
	}
}
