import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from 'typeorm';

@Entity('promo_codes')
export class PromoCode {
	@PrimaryGeneratedColumn()
	id: number;

	@Index({ unique: true })
	@Column({ type: 'varchar', length: 50 })
	code: string;

	@Column({ type: 'varchar', length: 50 })
	planCode: string;

	@Column({ type: 'integer', default: 1 })
	durationMonths: number;

	@Column({ type: 'integer', nullable: true })
	maxUses: number | null;

	@Column({ type: 'integer', default: 0 })
	usedCount: number;

	@Column({ nullable: true })
	expiresAt: Date | null;

	@Column({ type: 'boolean', default: true })
	isActive: boolean;

	@Column({ type: 'varchar', length: 255, nullable: true })
	description: string | null;

	@Column({ type: 'integer', nullable: true })
	createdByUserId: number | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;
}
