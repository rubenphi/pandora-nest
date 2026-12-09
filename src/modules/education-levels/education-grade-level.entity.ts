import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	OneToMany,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';
import { EducationLevel } from './education-level.entity';
import { Course } from '../courses/course.entity';

@Entity()
export class EducationGradeLevel {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ nullable: false, unique: true })
	code: string;

	@Column({ nullable: false })
	name: string;

	@Column({ type: 'int', nullable: false })
	order: number;

	@ManyToOne(() => EducationLevel, (level) => level.gradeLevels, {
		nullable: false,
	})
	@JoinColumn({ name: 'educationLevelId' })
	educationLevel: EducationLevel;

	@Column({ type: 'int', nullable: false })
	educationLevelId: number;

	@Column({ nullable: false, default: false })
	isMandatory: boolean;

	@Column({ nullable: false, default: false })
	grantsBachelorDegree: boolean;

	@Column({ nullable: false, default: false })
	grantsNormalistaDegree: boolean;

	@Column({ nullable: false, default: true })
	exist: boolean;

	@OneToMany(() => Course, (course) => course.educationGradeLevel)
	courses: Course[];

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
