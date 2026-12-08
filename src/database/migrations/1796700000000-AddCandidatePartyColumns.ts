import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddCandidatePartyColumns1796700000000
	implements MigrationInterface
{
	name = 'AddCandidatePartyColumns1796700000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('election_candidates');
		if (!table) return;

		if (!table.findColumnByName('partyColor')) {
			await queryRunner.addColumn(
				'election_candidates',
				new TableColumn({
					name: 'partyColor',
					type: 'varchar',
					isNullable: true,
				}),
			);
		}
		if (!table.findColumnByName('partySymbol')) {
			await queryRunner.addColumn(
				'election_candidates',
				new TableColumn({
					name: 'partySymbol',
					type: 'varchar',
					isNullable: true,
				}),
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const table = await queryRunner.getTable('election_candidates');
		if (!table) return;
		if (table.findColumnByName('partySymbol')) {
			await queryRunner.dropColumn('election_candidates', 'partySymbol');
		}
		if (table.findColumnByName('partyColor')) {
			await queryRunner.dropColumn('election_candidates', 'partyColor');
		}
	}
}
