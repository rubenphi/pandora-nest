import {
	Question } from '../questions/question.entity';
import { Lesson } from '../lessons/lesson.entity';
import {
	Entity,
	OneToMany,
	PrimaryGeneratedColumn,
	ManyToOne,
	JoinColumn,
	Column,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { Institute } from '../institutes/institute.entity';
import { Grade } from '../grades/grade.entity';
import { Answer } from '../answers/answer.entity';
import { EvaluationType } from './dto/evaluation-type.enum';

@Entity({ name: 'quizzes' })
export class Quiz {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column()
	title: string;

	@Column({ type: 'simple-enum', enum: ['group', 'individual'], default: 'group' })
	quizType: 'group' | 'individual';

	@Column({
		type: 'simple-enum',
		enum: ['knowledge', 'execution', 'behavior'],
		default: 'knowledge',
	})
	classification: 'knowledge' | 'execution' | 'behavior';

	@Column({
		type: 'simple-enum',
		enum: EvaluationType,
		default: EvaluationType.RELATIVE,
	})
	evaluationType: EvaluationType;

	@Column({
		type: 'simple-enum',
		enum: ['regular', 'improvement'],
		default: 'regular',
	})
	category: 'regular' | 'improvement';

	@OneToMany(() => Question, (question) => question.quiz)
	questions: Question[];

	@OneToMany(() => Answer, (answer) => answer.quiz)
	answers: Answer[];

	@ManyToOne(() => Lesson, (lesson) => lesson.quizzes)
	@JoinColumn({ name: 'lessonId' })
	lesson: Lesson;

	//default: 1
	@ManyToOne(() => Institute, (institute) => institute.quizzes)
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
