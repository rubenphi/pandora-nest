import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from 'typeorm';

export type SubscriptionStatus =
	| 'active'
	| 'trial'
	| 'grace_period'
	| 'expired'
	| 'cancelled';

export type BillingProvider = 'playstore' | 'pse' | 'manual' | 'none';

@Entity('institute_subscriptions')
export class InstituteSubscription {
	@PrimaryGeneratedColumn()
	id: number;

	@Index({ unique: true })
	@Column({ type: 'integer' })
	instituteId: number;

	@Column({ type: 'varchar', length: 50, default: 'FREE_TRIAL' })
	planCode: string;

	@Column({ type: 'varchar', length: 30, default: 'trial' })
	status: SubscriptionStatus;

	@Column({ type: 'varchar', length: 30, default: 'none' })
	billingProvider: BillingProvider;

	@Column({ type: 'varchar', length: 255, nullable: true })
	playStorePurchaseToken: string | null;

	@Index()
	@Column({ type: 'varchar', length: 255, nullable: true })
	ownerEmail: string | null;

	@Column({ type: 'datetime', nullable: true })
	currentPeriodStart: Date | null;

	@Column({ type: 'datetime', nullable: true })
	currentPeriodEnd: Date | null;

	@Column({ type: 'datetime', nullable: true })
	graceUntil: Date | null;

	@Column({ type: 'bigint', default: 0 })
	extraStorageBytes: number;

	@Column({ type: 'integer', nullable: true })
	maxTeachersOverride: number | null;

	@Column({ type: 'bigint', nullable: true })
	maxStorageBytesOverride: number | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;
}
