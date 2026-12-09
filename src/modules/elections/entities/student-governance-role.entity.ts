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
import { Area } from '../../areas/area.entity';
import { Course } from '../../courses/course.entity';
import { EducationGradeLevel } from '../../education-levels/education-grade-level.entity';
import { Institute } from '../../institutes/institute.entity';
import { Sede } from '../../sedes/sede.entity';
import { User } from '../../users/user.entity';
import { Election } from './election.entity';
import { GovernanceRoleCatalog } from './governance-role-catalog.entity';

@Entity({ name: 'student_governance_roles' })
export class StudentGovernanceRole {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'userId' })
	user: User;

	@ManyToOne(() => Institute, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@Column({ type: 'int' })
	year: number;

	@ManyToOne(() => GovernanceRoleCatalog, { nullable: false, eager: true })
	@JoinColumn({ name: 'roleCatalogId' })
	roleCatalog: GovernanceRoleCatalog;

	@ManyToOne(() => Course, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'courseId' })
	course: Course;

	@ManyToOne(() => EducationGradeLevel, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'educationGradeLevelId' })
	educationGradeLevel: EducationGradeLevel;

	@ManyToOne(() => Area, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'areaId' })
	area: Area;

	@ManyToOne(() => Sede, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'sedeId' })
	sede: Sede;

	@ManyToOne(() => Election, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'sourceElectionId' })
	sourceElection: Election;

	@ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'assignedById' })
	assignedBy: User;

	@Column({ default: true })
	active: boolean;

	@CreateDateColumn()
	assignedAt: Date;

	@Column({ nullable: true })
	revokedAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
