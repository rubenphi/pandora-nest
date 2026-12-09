import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from 'typeorm';

const SYNC_INFRA_TABLES = new Set([
	'sync_outbox',
	'sync_state',
	'sync_file_manifest',
]);

export class AddSyncMetadataColumns1796800000000 implements MigrationInterface {
	name = 'AddSyncMetadataColumns1796800000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const dbType = queryRunner.connection.options.type;
		const isPostgres = dbType === 'postgres';
		const dateColType = isPostgres ? 'timestamp' : 'datetime';
		const quote = (id: string) => (isPostgres ? `"${id}"` : `"${id}"`);

		const metadatas = queryRunner.connection.entityMetadatas || [];

		for (const meta of metadatas) {
			if (SYNC_INFRA_TABLES.has(meta.tableName)) continue;

			const table = await queryRunner.getTable(meta.tableName);
			if (!table) continue;

			if (!table.findColumnByName('syncUuid')) {
				await queryRunner.addColumn(
					meta.tableName,
					new TableColumn({
						name: 'syncUuid',
						type: 'varchar',
						length: '36',
						isNullable: true,
					}),
				);
			}

			if (!table.findColumnByName('originDeviceId')) {
				await queryRunner.addColumn(
					meta.tableName,
					new TableColumn({
						name: 'originDeviceId',
						type: 'varchar',
						length: '64',
						isNullable: true,
					}),
				);
			}

			if (!table.findColumnByName('updatedAt')) {
				await queryRunner.addColumn(
					meta.tableName,
					new TableColumn({
						name: 'updatedAt',
						type: dateColType,
						isNullable: true,
					}),
				);
			}

			if (!table.findColumnByName('deletedAt')) {
				await queryRunner.addColumn(
					meta.tableName,
					new TableColumn({
						name: 'deletedAt',
						type: dateColType,
						isNullable: true,
					}),
				);
			}

			// Poblar syncUuid masivamente en una sola consulta SQL (rápido incluso con decenas de miles de filas)
			if (isPostgres) {
				const pgHash = `md5(random()::text || clock_timestamp()::text)`;
				const pgUuidExpr = `(${pgHash}::text)`;
				await queryRunner.query(
					`UPDATE ${quote(meta.tableName)} SET ${quote('syncUuid')} = COALESCE(${quote('syncUuid')}, substr(${pgUuidExpr},1,8)||'-'||substr(${pgUuidExpr},9,4)||'-4'||substr(${pgUuidExpr},14,3)||'-a'||substr(${pgUuidExpr},18,3)||'-'||substr(${pgUuidExpr},21,12)), ${quote('updatedAt')} = COALESCE(${quote('updatedAt')}, NOW()) WHERE ${quote('syncUuid')} IS NULL`,
				);
			} else {
				const sqliteUuidExpr = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))`;
				await queryRunner.query(
					`UPDATE ${quote(meta.tableName)} SET ${quote('syncUuid')} = ${sqliteUuidExpr}, ${quote('updatedAt')} = COALESCE(${quote('updatedAt')}, CURRENT_TIMESTAMP) WHERE ${quote('syncUuid')} IS NULL`,
				);
			}

			// Índice en syncUuid para búsquedas rápidas durante la sincronización
			const indexName = `IDX_${meta.tableName}_syncUuid`;
			const refreshedTable = await queryRunner.getTable(meta.tableName);
			const hasIndex = refreshedTable?.indices.some(
				(idx) => idx.name === indexName || idx.columnNames.includes('syncUuid'),
			);
			if (!hasIndex) {
				await queryRunner.createIndex(
					meta.tableName,
					new TableIndex({
						name: indexName,
						columnNames: ['syncUuid'],
					}),
				);
			}
		}
	}

	public async down(_queryRunner: QueryRunner): Promise<void> {
		// Migración aditiva segura: no se eliminan columnas de sincronización en rollback
	}
}
