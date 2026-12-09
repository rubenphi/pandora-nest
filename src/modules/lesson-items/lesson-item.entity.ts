import {
	Column,
	Entity,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { Lesson } from '../lessons/lesson.entity';
import { Institute } from '../institutes/institute.entity';

export enum ContentType {
	QUIZ = 'QUIZ',
	ACTIVITY = 'ACTIVITY',
	MATERIAL = 'MATERIAL',
}

@Entity({ name: 'lesson_items' })
export class LessonItem {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Lesson, (lesson) => lesson.items)
	lesson: Lesson;

	@Column()
	order: number;

	@Column({ type: 'simple-enum', enum: ContentType })
	contentType: ContentType;

	@Column('int')
	contentId: number;

	@ManyToOne(() => Institute, (institute) => institute.lessonItems)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
