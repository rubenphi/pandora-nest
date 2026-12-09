import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToMany,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Answer } from '../answers/answer.entity';
import { Area } from '../areas/area.entity';
import { Course } from '../courses/course.entity';
import { Group } from '../groups/group.entity';
import { Lesson } from '../lessons/lesson.entity';
import { Option } from '../options/option.entity';
import { Period } from '../periods/period.entity';
import { Question } from '../questions/question.entity';
import { User } from '../users/user.entity';
import { Invitation } from '../invitations/invitation.entity';
import { Quiz } from '../quizzes/quiz.entity';
import { Material } from '../materials/material.entity';
import { LessonItem } from '../lesson-items/lesson-item.entity';
import { Activity } from '../activities/activity.entity';
import { Criterion } from '../criteria/criterion.entity';
import { Grade } from '../grades/grade.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';
import { Sede } from '../sedes/sede.entity';
import { BrandingConfig } from './branding.interface';

export interface DimensionWeights {
	saber: number;
	hacer: number;
	ser: number;
}

export interface LetterGradeItem {
	letter: string;
	minPercentage: number;
	passing: boolean;
	description?: string;
}

export interface GradingScaleConfig {
	type: 'numeric' | 'letter';
	min: number;
	max: number;
	passingGrade: number;
	decimals: number;
	letterGrades?: LetterGradeItem[];
}

export interface PerformanceLevel {
	min: number;
	max: number;
	label: string;
	color: string;
}

export interface PerformanceLevelsConfig {
	superior: PerformanceLevel;
	alto: PerformanceLevel;
	basico: PerformanceLevel;
	bajo: PerformanceLevel;
}

export interface RecoveryLimitsConfig {
	maxReinforcementGrade: number; // Nota máxima para actividades/promedio de refuerzo (default 4.0)
	maxRemedialGrade: number;      // Nota máxima para actividades/promedio de nivelación (default 4.0)
}

export interface AcademicYearConfig {
	dimensionWeights?: DimensionWeights;
	gradingScale?: GradingScaleConfig;
	performanceLevels?: PerformanceLevelsConfig;
	recoveryLimits?: RecoveryLimitsConfig;
}

export interface AcademicConfig extends AcademicYearConfig {
	historyByYear?: Record<string, AcademicYearConfig>;
}

export const DEFAULT_ACADEMIC_CONFIG: AcademicConfig = {
	dimensionWeights: {
		saber: 33.33,
		hacer: 33.33,
		ser: 33.34,
	},
	recoveryLimits: {
		maxReinforcementGrade: 4.0,
		maxRemedialGrade: 4.0,
	},
	gradingScale: {
		type: 'numeric',
		min: 1.0,
		max: 5.0,
		passingGrade: 3.0,
		decimals: 1,
	},
	performanceLevels: {
		bajo: { min: 1.0, max: 2.9, label: 'Desempeño Bajo', color: '#ef4444' },
		basico: { min: 3.0, max: 3.9, label: 'Desempeño Básico', color: '#f59e0b' },
		alto: { min: 4.0, max: 4.5, label: 'Desempeño Alto', color: '#10b981' },
		superior: { min: 4.6, max: 5.0, label: 'Desempeño Superior', color: '#059669' },
	},
};

@Entity()
export class Institute {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false })
	name: string;
	@OneToMany(() => Answer, (answer) => answer.institute)
	answers: Answer[];
	@OneToMany(() => Course, (course) => course.institute)
	courses: Course[];
	@OneToMany(() => Sede, (sede) => sede.institute)
	sedes: Sede[];
	@OneToMany(() => Area, (area) => area.institute)
	areas: Area[];
	@OneToMany(() => Group, (group) => group.institute)
	groups: Group[];
	@OneToMany(() => Lesson, (lesson) => lesson.institute)
	lessons: Lesson[];
	@OneToMany(() => Option, (option) => option.institute)
	options: Option[];
	@OneToMany(() => Period, (period) => period.institute)
	periods: Period[];
	@OneToMany(() => Question, (question) => question.institute)
	questions: Question[];
	@OneToMany(() => Quiz, (quiz) => quiz.institute)
	quizzes: Quiz[];
	@OneToMany(() => Material, (material) => material.institute)
	materials: Material[];
	@OneToMany(() => LessonItem, (lessonItem) => lessonItem.institute)
	lessonItems: LessonItem[];
	@OneToMany(() => Invitation, (invitation) => invitation.institute)
	invitations: Invitation[];
	@OneToMany(() => User, (user) => user.institute)
	users: User[];
	@OneToMany(() => Activity, (activity) => activity.institute)
	activities: Activity[];
	@OneToMany(() => Criterion, (criterion) => criterion.institute)
	criteria: Criterion[];
	@OneToMany(() => Grade, (grade) => grade.institute)
	grades: Grade[];
	@OneToMany(() => StudentCriterionScore, (score) => score.institute)
	studentCriterionScores: StudentCriterionScore[];
	@ManyToOne(() => User, (user) => user.institute, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'userId' })
	owner: User;
	@Column({ type: 'simple-json', nullable: true })
	academicConfig?: AcademicConfig | null;
	@Column({ type: 'simple-json', nullable: true })
	brandingConfig?: BrandingConfig | null;
	/** Orden en que se muestran juntos el nombre y el apellido de las personas. */
	@Column({ type: 'varchar', length: 16, default: 'lastName-first' })
	nameOrder: 'name-first' | 'lastName-first';
	@Column({ nullable: false })
	exist: boolean;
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
