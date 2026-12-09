import {
	Activity } from '../activities/activity.entity';
import {
	Entity,
	ManyToOne,
	PrimaryGeneratedColumn,
	Column,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'student_criterion_permissions' })
export class StudentCriterionPermission {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'int' })
	reviserId: number;

	@Column({ type: 'simple-enum', enum: ['Group', 'User'] })
	reviserType: 'Group' | 'User';

	@Column({ type: 'int' })
	revisedId: number;

	@Column({ type: 'simple-enum', enum: ['Group', 'User'] })
	revisedType: 'Group' | 'User';

	@ManyToOne(() => Activity, {
		onDelete: 'CASCADE',
	})
	activity: Activity;

	@Column({ type: 'boolean', default: false })
	expired: boolean;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
