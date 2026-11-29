import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToOne,
	ManyToOne,
	JoinColumn,
} from 'typeorm';
import { Lesson } from '../lessons/lesson.entity';
import { LessonPlanTemplate } from './lesson-plan-template.entity';
import { User } from '../users/user.entity';
import { LessonPlanSchema } from './lesson-plan-template.entity';

@Entity({ name: 'lesson_plans' })
export class LessonPlan {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@OneToOne(() => Lesson, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'lessonId' })
	lesson: Lesson;

	@ManyToOne(() => LessonPlanTemplate, { nullable: false })
	@JoinColumn({ name: 'templateId' })
	template: LessonPlanTemplate;

	@Column({ type: 'simple-json' })
	data: Record<string, any>;

	@Column({ type: 'simple-json', nullable: true })
	schemaSnapshot: LessonPlanSchema;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'teacherId' })
	teacher: User;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;
}