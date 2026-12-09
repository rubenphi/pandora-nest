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
import { Area } from '../../areas/area.entity';
import { EducationGradeLevel } from '../../education-levels/education-grade-level.entity';
import { User } from '../../users/user.entity';

export type ReportCodeBankType = 'AREA' | 'GENERAL';
export type ReportCodeBankStatus = 'OPEN' | 'CLOSED';

@Entity()
@Index(['institute', 'year', 'type', 'area', 'educationGradeLevel'])
export class ReportCodeBank {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Institute)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@Column({ type: 'int' })
	year: number;

	@Column({ type: 'varchar', length: 20 })
	type: ReportCodeBankType;

	@ManyToOne(() => Area, { nullable: true })
	@JoinColumn({ name: 'areaId' })
	area: Area | null;

	@ManyToOne(() => EducationGradeLevel, { nullable: true })
	@JoinColumn({ name: 'educationGradeLevelId' })
	educationGradeLevel: EducationGradeLevel | null;

	@Column({ type: 'varchar', length: 20, default: 'OPEN' })
	status: ReportCodeBankStatus;

	@Column({ type: 'simple-json', nullable: true })
	codes: Array<{ code: number; label: string }> | null;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'createdById' })
	createdBy: User | null;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'closedById' })
	closedBy: User | null;

	@Column({ type: 'datetime', nullable: true })
	closedAt: Date | null;

	@Column({ type: 'datetime', nullable: true })
	editableUntil: Date | null;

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
