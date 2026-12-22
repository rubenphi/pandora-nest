import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

export class AddPromoCodesAndPaymentTransactions1797000000000
	implements MigrationInterface
{
	name = 'AddPromoCodesAndPaymentTransactions1797000000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const isPostgres = queryRunner.connection.options.type === 'postgres';
		const dateType = isPostgres ? 'timestamp' : 'datetime';
		const idColumn = {
			name: 'id',
			type: 'integer',
			isPrimary: true,
			isGenerated: true,
			generationStrategy: 'increment' as const,
		};

		if (!(await queryRunner.hasTable('promo_codes'))) {
			await queryRunner.createTable(
				new Table({
					name: 'promo_codes',
					columns: [
						idColumn,
						{ name: 'code', type: 'varchar', length: '50', isUnique: true },
						{ name: 'planCode', type: 'varchar', length: '50' },
						{ name: 'durationMonths', type: 'integer', default: 1 },
						{ name: 'maxUses', type: 'integer', isNullable: true },
						{ name: 'usedCount', type: 'integer', default: 0 },
						{ name: 'expiresAt', type: dateType, isNullable: true },
						{ name: 'isActive', type: 'boolean', default: true },
						{ name: 'description', type: 'varchar', length: '255', isNullable: true },
						{ name: 'createdByUserId', type: 'integer', isNullable: true },
						{ name: 'createdAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
						{ name: 'updatedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					],
				}),
				true,
			);
		}

		if (!(await queryRunner.hasTable('promo_code_redemptions'))) {
			await queryRunner.createTable(
				new Table({
					name: 'promo_code_redemptions',
					columns: [
						idColumn,
						{ name: 'promoCodeId', type: 'integer' },
						{ name: 'instituteId', type: 'integer' },
						{ name: 'redeemedByUserId', type: 'integer', isNullable: true },
						{ name: 'redeemedByEmail', type: 'varchar', length: '255', isNullable: true },
						{ name: 'planCode', type: 'varchar', length: '50' },
						{ name: 'durationMonths', type: 'integer' },
						{ name: 'redeemedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					],
				}),
				true,
			);
			await queryRunner.createIndex(
				'promo_code_redemptions',
				new TableIndex({
					name: 'IDX_promo_redemption_code_institute',
					columnNames: ['promoCodeId', 'instituteId'],
					isUnique: true,
				}),
			);
		}

		if (!(await queryRunner.hasTable('payment_transactions'))) {
			await queryRunner.createTable(
				new Table({
					name: 'payment_transactions',
					columns: [
						idColumn,
						{ name: 'reference', type: 'varchar', length: '120', isUnique: true },
						{ name: 'instituteId', type: 'integer' },
						{ name: 'userId', type: 'integer', isNullable: true },
						{ name: 'ownerEmail', type: 'varchar', length: '255', isNullable: true },
						{ name: 'provider', type: 'varchar', length: '30' },
						{ name: 'externalTransactionId', type: 'varchar', length: '255', isNullable: true },
						{ name: 'planCode', type: 'varchar', length: '50' },
						{ name: 'billingCycle', type: 'varchar', length: '20', default: "'monthly'" },
						{ name: 'periodMonths', type: 'integer', default: 1 },
						{ name: 'amountInCents', type: 'integer', default: 0 },
						{ name: 'currency', type: 'varchar', length: '10', default: "'COP'" },
						{ name: 'status', type: 'varchar', length: '30', default: "'PENDING'" },
						{ name: 'rawPayload', type: 'text', isNullable: true },
						{ name: 'appliedAt', type: dateType, isNullable: true },
						{ name: 'createdAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
						{ name: 'updatedAt', type: dateType, default: 'CURRENT_TIMESTAMP' },
					],
				}),
				true,
			);
			await queryRunner.createIndex(
				'payment_transactions',
				new TableIndex({
					name: 'IDX_payment_tx_institute',
					columnNames: ['instituteId'],
				}),
			);
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable('payment_transactions', true);
		await queryRunner.dropTable('promo_code_redemptions', true);
		await queryRunner.dropTable('promo_codes', true);
	}
}
