import {
	Column,
	CreateDateColumn,
	Entity,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Activity } from '../activities/activity.entity';
import { Institute } from '../institutes/institute.entity';

@Entity({ name: 'activity_evidences' })
export class ActivityEvidence {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'text' })
	pdfUrl: string;

	@Column({ type: 'varchar', length: 255 })
	filename: string;

	@ManyToOne(() => User)
	@JoinColumn({ name: 'studentId' })
	student: User;

	@Column({ type: 'int' })
	studentId: number;

	@ManyToOne(() => Activity)
	@JoinColumn({ name: 'activityId' })
	activity: Activity;

	@Column({ type: 'int' })
	activityId: number;

	@ManyToOne(() => Institute)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@Column({ type: 'int' })
	instituteId: number;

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
