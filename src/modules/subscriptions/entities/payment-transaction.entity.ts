import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from 'typeorm';

export type PaymentProvider = 'wompi' | 'playstore' | 'manual';
export type PaymentBillingCycle = 'monthly' | 'yearly';
export type PaymentTransactionStatus =
	| 'PENDING'
	| 'APPROVED'
	| 'DECLINED'
	| 'VOIDED'
	| 'ERROR';

@Entity('payment_transactions')
export class PaymentTransaction {
	@PrimaryGeneratedColumn()
	id: number;

	@Index({ unique: true })
	@Column({ type: 'varchar', length: 120 })
	reference: string;

	@Index()
	@Column({ type: 'integer' })
	instituteId: number;

	@Column({ type: 'integer', nullable: true })
	userId: number | null;

	@Column({ type: 'varchar', length: 255, nullable: true })
	ownerEmail: string | null;

	@Column({ type: 'varchar', length: 30 })
	provider: PaymentProvider;

	@Column({ type: 'varchar', length: 255, nullable: true })
	externalTransactionId: string | null;

	@Column({ type: 'varchar', length: 50 })
	planCode: string;

	@Column({ type: 'varchar', length: 20, default: 'monthly' })
	billingCycle: PaymentBillingCycle;

	@Column({ type: 'integer', default: 1 })
	periodMonths: number;

	@Column({ type: 'integer', default: 0 })
	amountInCents: number;

	@Column({ type: 'varchar', length: 10, default: 'COP' })
	currency: string;

	@Column({ type: 'varchar', length: 30, default: 'PENDING' })
	status: PaymentTransactionStatus;

	@Column({ type: 'text', nullable: true })
	rawPayload: string | null;

	@Column({ nullable: true })
	appliedAt: Date | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;
}
