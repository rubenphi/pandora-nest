import {
	Column,
	CreateDateColumn,
	Entity,
	JoinColumn,
	ManyToOne,
	OneToMany,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Area } from '../../areas/area.entity';
import { Course } from '../../courses/course.entity';
import { EducationGradeLevel } from '../../education-levels/education-grade-level.entity';
import { Institute } from '../../institutes/institute.entity';
import { Sede } from '../../sedes/sede.entity';
import { User } from '../../users/user.entity';
import { ElectionCandidate } from './election-candidate.entity';
import { GovernanceRoleCatalog } from './governance-role-catalog.entity';

export enum ElectionScope {
	INSTITUTE = 'INSTITUTE',
	SEDE = 'SEDE',
	GRADE_LEVEL = 'GRADE_LEVEL',
	COURSE = 'COURSE',
	COUNCIL = 'COUNCIL',
	CUSTOM_COURSE = 'CUSTOM_COURSE',
}

export enum ElectionStatus {
	DRAFT = 'DRAFT',
	OPEN = 'OPEN',
	CLOSED = 'CLOSED',
}

export enum MultiSalonVoceroPhase {
	NONE = 'NONE',
	COURSE_VOCERO = 'COURSE_VOCERO',
	GRADE_VOCERO = 'GRADE_VOCERO',
}

@Entity({ name: 'elections' })
export class Election {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column()
	title: string;

	@Column({ type: 'text', nullable: true })
	description: string;

	@Column({ type: 'int' })
	year: number;

	@Column({
		type: 'simple-enum',
		enum: ElectionScope,
		default: ElectionScope.INSTITUTE,
	})
	scope: ElectionScope;

	@Column({
		type: 'simple-enum',
		enum: ElectionStatus,
		default: ElectionStatus.DRAFT,
	})
	status: ElectionStatus;

	@Column({ default: true })
	isOfficialRole: boolean;

	@ManyToOne(() => GovernanceRoleCatalog, { nullable: true, eager: true })
	@JoinColumn({ name: 'roleCatalogId' })
	roleCatalog: GovernanceRoleCatalog;

	@ManyToOne(() => Institute, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@ManyToOne(() => Sede, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'sedeId' })
	sede: Sede;

	@ManyToOne(() => EducationGradeLevel, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'educationGradeLevelId' })
	educationGradeLevel: EducationGradeLevel;

	@ManyToOne(() => Course, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'courseId' })
	course: Course;

	@ManyToOne(() => Area, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'areaId' })
	area: Area;

	@ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'createdById' })
	createdBy: User;

	@Column({ default: true })
	allowBlankVote: boolean;

	@Column({ type: 'int', default: 0 })
	quorumPercent: number;

	@Column({
		type: 'simple-enum',
		enum: MultiSalonVoceroPhase,
		default: MultiSalonVoceroPhase.NONE,
	})
	multiSalonVoceroPhase: MultiSalonVoceroPhase;

	@Column({ nullable: true })
	opensAt: Date;

	@Column({ nullable: true })
	closesAt: Date;

	@Column({ nullable: true })
	closedAt: Date;

	@OneToMany(() => ElectionCandidate, (candidate) => candidate.election)
	candidates: ElectionCandidate[];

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
