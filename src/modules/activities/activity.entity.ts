import {
	Column,
	Entity,
	JoinColumn,
	ManyToOne,
	OneToMany,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { Criterion } from '../criteria/criterion.entity';
import { Institute } from '../institutes/institute.entity';
import { Lesson } from '../lessons/lesson.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';

@Entity({ name: 'activities' })
export class Activity {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column()
	title: string;

	@Column({ type: 'text', nullable: true })
	instructions: string;

	@Column({ type: 'simple-array', nullable: true })
	classifications: string[];

	@Column({ type: 'varchar', length: 20, default: 'individual' })
	activityType: 'group' | 'individual';

	@Column({ type: 'boolean', default: false })
	isClosed: boolean;

	@ManyToOne(() => Lesson, (lesson) => lesson.activities)
	@JoinColumn({ name: 'lessonId' })
	lesson: Lesson;

	@OneToMany(() => Criterion, (criterion) => criterion.activity)
	criteria: Criterion[];

	@OneToMany(() => StudentCriterionScore, (score) => score.activity)
	studentCriterionScores: StudentCriterionScore[];

	@ManyToOne(() => Institute, (institute) => institute.activities)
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
