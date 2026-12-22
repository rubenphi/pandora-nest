import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('promo_code_redemptions')
@Index(['promoCodeId', 'instituteId'], { unique: true })
export class PromoCodeRedemption {
	@PrimaryGeneratedColumn()
	id: number;

	@Index()
	@Column({ type: 'integer' })
	promoCodeId: number;

	@Index()
	@Column({ type: 'integer' })
	instituteId: number;

	@Column({ type: 'integer', nullable: true })
	redeemedByUserId: number | null;

	@Column({ type: 'varchar', length: 255, nullable: true })
	redeemedByEmail: string | null;

	@Column({ type: 'varchar', length: 50 })
	planCode: string;

	@Column({ type: 'integer' })
	durationMonths: number;

	@CreateDateColumn()
	redeemedAt: Date;
}
