import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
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
}
