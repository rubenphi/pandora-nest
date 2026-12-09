import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	JoinColumn,
	Index,
	DeleteDateColumn,
} from 'typeorm';
import { Institute } from '../../institutes/institute.entity';
import { Period } from '../../periods/period.entity';
import { User } from '../../users/user.entity';

@Entity()
@Index(['institute', 'period', 'year'], { unique: true })
export class PeriodDeadline {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Institute)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@ManyToOne(() => Period)
	@JoinColumn({ name: 'periodId' })
	period: Period;

	@Column({ type: 'int' })
	year: number;

	@Column({ type: 'datetime' })
	deadlineAt: Date;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'createdById' })
	createdBy: User | null;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'updatedById' })
	updatedBy: User | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
