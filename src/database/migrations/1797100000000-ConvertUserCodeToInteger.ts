import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class ConvertUserCodeToInteger1797100000000
	implements MigrationInterface
{
	name = 'ConvertUserCodeToInteger1797100000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('user');
		if (!table) return;

		const codeColumn = table.findColumnByName('code');
		if (!codeColumn) return;

		const currentType = codeColumn.type.toLowerCase();
		if (
			currentType === 'int' ||
			currentType === 'int4' ||
			currentType === 'integer'
		) {
			return;
		}

		const dbType = queryRunner.connection.options.type;

		if (dbType === 'postgres') {
			await queryRunner.query(`
				UPDATE "user"
				SET "code" = COALESCE(NULLIF(regexp_replace("code"::text, '[^0-9]', '', 'g'), ''), '0'),
					"updatedAt" = CURRENT_TIMESTAMP
				WHERE "code"::text ~ '[^0-9]'
			`);

			await queryRunner.query(`
				ALTER TABLE "user"
				ALTER COLUMN "code" TYPE integer
				USING "code"::integer
			`);
		} else {
			const rows: Array<{ id: number; code: string | number | null }> =
				await queryRunner.query(`SELECT id, code FROM "user"`);

			for (const row of rows) {
				const raw = row.code == null ? '' : String(row.code);
				const cleaned = raw.replace(/\D+/g, '') || '0';
				if (cleaned !== raw) {
					await queryRunner.query(
						`UPDATE "user" SET code = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
						[cleaned, row.id],
					);
				}
			}

			await queryRunner.changeColumn(
				'user',
				'code',
				new TableColumn({
					name: 'code',
					type: 'int',
					isNullable: false,
				}),
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('user');
		if (!table) return;

		const codeColumn = table.findColumnByName('code');
		if (!codeColumn) return;

		const currentType = codeColumn.type.toLowerCase();
		if (currentType === 'varchar' || currentType === 'character varying') {
			return;
		}

		const dbType = queryRunner.connection.options.type;

		if (dbType === 'postgres') {
			await queryRunner.query(`
				ALTER TABLE "user"
				ALTER COLUMN "code" TYPE character varying
				USING "code"::text
			`);
		} else {
			await queryRunner.changeColumn(
				'user',
				'code',
				new TableColumn({
					name: 'code',
					type: 'varchar',
					isNullable: false,
				}),
			);
		}
	}
}
