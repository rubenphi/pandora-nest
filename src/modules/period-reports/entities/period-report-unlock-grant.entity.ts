import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	ManyToOne,
	JoinColumn,
} from 'typeorm';
import { User } from '../../users/user.entity';

@Entity()
export class PeriodReportUnlockGrant {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => User)
	@JoinColumn({ name: 'userId' })
	user: User;

	@Column({ type: 'int' })
	instituteId: number;

	@Column({ type: 'int' })
	courseId: number;

	@Column({ type: 'int' })
	periodId: number;

	@Column({ type: 'int' })
	year: number;

	@Column({ type: 'varchar' })
	targetId: string;

	@Column({ type: 'datetime' })
	expiresAt: Date;

	@Column({ type: 'boolean', default: true })
	active: boolean;

	@CreateDateColumn()
	createdAt: Date;
}
