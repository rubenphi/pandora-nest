import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';

export interface LessonPlanField {
	id: string;
	label: string;
	type: 'short_text' | 'long_text' | 'date';
	description?: string;
	required?: boolean;
	order?: number;
}

export interface LessonPlanSection {
	id: string;
	title: string;
	description?: string;
	order?: number;
	fields: LessonPlanField[];
}

export interface LessonPlanSchema {
	sections: LessonPlanSection[];
}

@Entity({ name: 'lesson_plan_templates' })
export class LessonPlanTemplate {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ default: 'Formato General de Planeación' })
	title: string;

	@Column({ type: 'int' })
	version: number;

	@Column({ type: 'int', nullable: false, default: new Date().getFullYear() })
	year: number;

	@Column({ default: true })
	isActive: boolean;

	@Column({ type: 'simple-json' })
	schema: LessonPlanSchema;

	@ManyToOne(() => Institute, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'createdById' })
	createdBy: User;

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