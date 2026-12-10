import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class AddElectionsTables1796600000000 implements MigrationInterface {
	name = 'AddElectionsTables1796600000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const dateType = isPostgres ? 'timestamp' : 'datetime';
		await queryRunner.createTable(
			new Table({
				name: 'governance_role_catalog',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'code', type: 'varchar', isUnique: true },
					{ name: 'name', type: 'varchar' },
					{ name: 'category', type: 'varchar' },
					{ name: 'scope', type: 'varchar' },
					{ name: 'maxSlots', type: 'integer', default: 1 },
					{
						name: 'assignmentMethod',
						type: 'varchar',
						default: "'BOTH'",
					},
					{ name: 'requiresGradeCode', type: 'varchar', isNullable: true },
					{ name: 'requiresCouncilMember', type: 'boolean', default: false },
					{ name: 'active', type: 'boolean', default: true },
					{ name: 'createdAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					{ name: 'updatedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
				],
			}),
			true,
		);

		await queryRunner.createTable(
			new Table({
				name: 'elections',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'title', type: 'varchar' },
					{ name: 'description', type: 'text', isNullable: true },
					{ name: 'year', type: 'integer' },
					{ name: 'scope', type: 'varchar', default: "'INSTITUTE'" },
					{ name: 'status', type: 'varchar', default: "'DRAFT'" },
					{ name: 'isOfficialRole', type: 'boolean', default: true },
					{ name: 'roleCatalogId', type: 'integer', isNullable: true },
					{ name: 'instituteId', type: 'integer' },
					{ name: 'sedeId', type: 'integer', isNullable: true },
					{ name: 'educationGradeLevelId', type: 'integer', isNullable: true },
					{ name: 'courseId', type: 'integer', isNullable: true },
					{ name: 'areaId', type: 'integer', isNullable: true },
					{ name: 'createdById', type: 'integer' },
					{ name: 'allowBlankVote', type: 'boolean', default: true },
					{ name: 'quorumPercent', type: 'integer', default: 0 },
					{
						name: 'multiSalonVoceroPhase',
						type: 'varchar',
						default: "'NONE'",
					},
					{ name: 'opensAt', type: dateType, isNullable: true },
					{ name: 'closesAt', type: dateType, isNullable: true },
					{ name: 'closedAt', type: dateType, isNullable: true },
					{ name: 'createdAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					{ name: 'updatedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
				],
			}),
			true,
		);

		await queryRunner.createTable(
			new Table({
				name: 'election_candidates',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'electionId', type: 'integer' },
					{ name: 'studentId', type: 'integer', isNullable: true },
					{ name: 'displayName', type: 'varchar', isNullable: true },
					{ name: 'ballotNumber', type: 'integer', default: 1 },
					{ name: 'slogan', type: 'varchar', isNullable: true },
					{ name: 'proposal', type: 'text', isNullable: true },
					{ name: 'photoUrl', type: 'varchar', isNullable: true },
					{ name: 'isBlankVote', type: 'boolean', default: false },
					{ name: 'active', type: 'boolean', default: true },
					{ name: 'createdAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
				],
			}),
			true,
		);

		await queryRunner.createTable(
			new Table({
				name: 'election_voter_registry',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'electionId', type: 'integer' },
					{ name: 'userId', type: 'integer' },
					{ name: 'channel', type: 'varchar', default: "'VIRTUAL'" },
					{ name: 'receiptCode', type: 'varchar' },
					{ name: 'votedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
				],
				uniques: [
					{
						name: 'UQ_election_voter_registry_election_user',
						columnNames: ['electionId', 'userId'],
					},
				],
			}),
			true,
		);

		await queryRunner.createTable(
			new Table({
				name: 'election_ballots',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'electionId', type: 'integer' },
					{ name: 'candidateId', type: 'integer', isNullable: true },
					{ name: 'isBlankVote', type: 'boolean', default: false },
					{ name: 'isNullVote', type: 'boolean', default: false },
					{ name: 'channel', type: 'varchar', default: "'VIRTUAL'" },
					{ name: 'batchReference', type: 'varchar', isNullable: true },
					{ name: 'castAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
				],
			}),
			true,
		);

		await queryRunner.createTable(
			new Table({
				name: 'student_governance_roles',
				columns: [
					{
						name: 'id',
						type: 'integer',
						isPrimary: true,
						isGenerated: true,
						generationStrategy: 'increment',
					},
					{ name: 'userId', type: 'integer' },
					{ name: 'instituteId', type: 'integer' },
					{ name: 'year', type: 'integer' },
					{ name: 'roleCatalogId', type: 'integer' },
					{ name: 'courseId', type: 'integer', isNullable: true },
					{ name: 'educationGradeLevelId', type: 'integer', isNullable: true },
					{ name: 'areaId', type: 'integer', isNullable: true },
					{ name: 'sedeId', type: 'integer', isNullable: true },
					{ name: 'sourceElectionId', type: 'integer', isNullable: true },
					{ name: 'assignedById', type: 'integer', isNullable: true },
					{ name: 'active', type: 'boolean', default: true },
					{ name: 'assignedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					{ name: 'revokedAt', type: dateType, isNullable: true },
				],
			}),
			true,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable('student_governance_roles', true);
		await queryRunner.dropTable('election_ballots', true);
		await queryRunner.dropTable('election_voter_registry', true);
		await queryRunner.dropTable('election_candidates', true);
		await queryRunner.dropTable('elections', true);
		await queryRunner.dropTable('governance_role_catalog', true);
	}
}
