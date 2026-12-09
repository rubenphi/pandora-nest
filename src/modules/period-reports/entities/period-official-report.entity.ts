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
import { Course } from '../../courses/course.entity';
import { Period } from '../../periods/period.entity';
import { User } from '../../users/user.entity';
import { PeriodReportSheet } from './period-report-sheet.entity';

export enum PeriodOfficialReportStatus {
	Generated = 'GENERATED',
	Failed = 'FAILED',
}

@Entity()
@Index(['student', 'course', 'period', 'year'], { unique: true })
export class PeriodOfficialReport {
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

	@Column({ type: 'int' })
	year: number;

	@ManyToOne(() => User)
	@JoinColumn({ name: 'studentId' })
	student: User;

	@Column({ type: 'varchar', default: PeriodOfficialReportStatus.Generated })
	status: PeriodOfficialReportStatus;

	@Column({ type: 'datetime', nullable: true })
	generatedAt: Date | null;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'generatedById' })
	generatedBy: User | null;

	@Column({ type: 'varchar' })
	filePath: string;

	@Column({ type: 'varchar' })
	fileName: string;

	@ManyToOne(() => PeriodReportSheet, { nullable: true })
	@JoinColumn({ name: 'sourceSheetId' })
	sourceSheet: PeriodReportSheet | null;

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
