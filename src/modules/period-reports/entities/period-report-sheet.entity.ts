import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	JoinColumn,
	Index,
	OneToMany,
	DeleteDateColumn,
} from 'typeorm';
import { Institute } from '../../institutes/institute.entity';
import { Course } from '../../courses/course.entity';
import { Period } from '../../periods/period.entity';
import { Area } from '../../areas/area.entity';
import { User } from '../../users/user.entity';
import { PeriodReportSheetStudent } from './period-report-sheet-student.entity';

export enum PeriodReportSheetStatus {
	Submitted = 'SUBMITTED',
	LockedByOfficial = 'LOCKED_BY_OFFICIAL',
	ReopenedByAuth = 'REOPENED_BY_AUTH',
}

@Entity()
@Index(['course', 'period', 'year', 'area'], { unique: true })
export class PeriodReportSheet {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Institute)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@ManyToOne(() => Course)
	@JoinColumn({ name: 'courseId' })
	course: Course;

	@ManyToOne(() => Period)
	@JoinColumn({ name: 'periodId' })
	period: Period;

	@ManyToOne(() => Area, { nullable: false })
	@JoinColumn({ name: 'areaId' })
	area: Area;

	@Column({ type: 'int' })
	year: number;

	@Column({ type: 'varchar', default: PeriodReportSheetStatus.Submitted })
	status: PeriodReportSheetStatus;

	@Column({ type: 'datetime', nullable: true })
	submittedAt: Date | null;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'submittedById' })
	submittedBy: User | null;

	@Column({ type: 'datetime', nullable: true })
	lockedAt: Date | null;

	@Column({ type: 'varchar', nullable: true })
	lockReason: string | null;

	@Column({ type: 'simple-json', nullable: true })
	personalCodes: Array<{ code: number; label: string }> | null;

	@OneToMany(() => PeriodReportSheetStudent, (s) => s.sheet, { cascade: true })
	students: PeriodReportSheetStudent[];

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
