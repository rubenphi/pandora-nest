import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class EnsureSyncInfraTables1796800000001 implements MigrationInterface {
	name = 'EnsureSyncInfraTables1796800000001';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const dateColType = isPostgres ? 'timestamp' : 'datetime';
		const nowDefault = isPostgres ? 'CURRENT_TIMESTAMP' : 'CURRENT_TIMESTAMP';

		if (!(await queryRunner.hasTable('sync_outbox'))) {
			await queryRunner.createTable(
				new Table({
					name: 'sync_outbox',
					columns: [
						{
							name: 'id',
							type: isPostgres ? 'serial' : 'integer',
							isPrimary: true,
							isGenerated: true,
							generationStrategy: 'increment',
						},
						{ name: 'entityName', type: 'varchar', length: '100', isNullable: false },
						{ name: 'recordId', type: 'int', isNullable: true },
						{ name: 'syncUuid', type: 'varchar', length: '36', isNullable: false },
						{ name: 'operation', type: 'varchar', length: '16', isNullable: false },
						{ name: 'payloadJson', type: 'text', isNullable: false },
						{ name: 'createdAt', type: dateColType, default: nowDefault },
						{ name: 'syncedAt', type: dateColType, isNullable: true },
					],
				}),
				true,
			);
		}

		if (!(await queryRunner.hasTable('sync_state'))) {
			await queryRunner.createTable(
				new Table({
					name: 'sync_state',
					columns: [
						{
							name: 'id',
							type: isPostgres ? 'serial' : 'integer',
							isPrimary: true,
							isGenerated: true,
							generationStrategy: 'increment',
						},
						{ name: 'targetId', type: 'varchar', length: '180', isUnique: true },
						{ name: 'targetType', type: 'varchar', length: '20', isNullable: false },
						{ name: 'targetUrl', type: 'varchar', length: '255', isNullable: false },
						{ name: 'lastPullAt', type: dateColType, isNullable: true },
						{ name: 'lastPushAt', type: dateColType, isNullable: true },
						{ name: 'updatedAt', type: dateColType, default: nowDefault },
					],
				}),
				true,
			);
		}

		if (!(await queryRunner.hasTable('sync_file_manifest'))) {
			await queryRunner.createTable(
				new Table({
					name: 'sync_file_manifest',
					columns: [
						{
							name: 'id',
							type: isPostgres ? 'serial' : 'integer',
							isPrimary: true,
							isGenerated: true,
							generationStrategy: 'increment',
						},
						{ name: 'sha256', type: 'varchar', length: '64', isUnique: true },
						{ name: 'relativePath', type: 'varchar', length: '500', isNullable: false },
						{ name: 'filename', type: 'varchar', length: '255', isNullable: true },
						{ name: 'mimeType', type: 'varchar', length: '120', isNullable: true },
						{ name: 'size', type: 'int', default: 0 },
						{ name: 'uploadedToTarget', type: 'boolean', default: false },
						{ name: 'uploadedTargetsJson', type: 'text', isNullable: true },
						{ name: 'createdAt', type: dateColType, default: nowDefault },
					],
				}),
				true,
			);
		}
	}

	public async down(_queryRunner: QueryRunner): Promise<void> {}
}
