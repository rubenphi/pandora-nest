import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';

/** Permiso derivado que sostiene el orden fijo tras consumir el código. */
@Entity()
export class FixedOrderGrant {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'varchar', nullable: false, unique: true })
	grantId: string;

	@Column({ nullable: false })
	userId: number;

	@Column({ type: 'varchar', nullable: false })
	quizId: string;

	@Column({ type: 'datetime', nullable: false })
	expiresAt: Date;

	@CreateDateColumn()
	createdAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
