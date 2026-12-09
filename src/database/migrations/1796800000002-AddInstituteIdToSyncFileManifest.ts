import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddInstituteIdToSyncFileManifest1796800000002
	implements MigrationInterface
{
	name = 'AddInstituteIdToSyncFileManifest1796800000002';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('sync_file_manifest');
		if (!table) return;
		if (!table.findColumnByName('instituteId')) {
			await queryRunner.addColumn(
				'sync_file_manifest',
				new TableColumn({
					name: 'instituteId',
					type: 'int',
					isNullable: true,
				}),
			);
		}
	}

	public async down(_queryRunner: QueryRunner): Promise<void> {}
}
