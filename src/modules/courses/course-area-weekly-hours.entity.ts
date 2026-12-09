import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Course } from './course.entity';
import { Area } from '../areas/area.entity';

/**
 * Plan 23: intensidad horaria semanal (IHS) por curso, asignatura y año lectivo.
 * Se guarda por año para conservar el histórico cuando cambia la carga horaria.
 */
@Entity('course_area_weekly_hours')
@Index('UQ_course_area_weekly_hours', ['course', 'area', 'year'], { unique: true })
export class CourseAreaWeeklyHours {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Course, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'courseId' })
	course: Course;

	@ManyToOne(() => Area, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'areaId' })
	area: Area;

	@Column({ type: 'int' })
	year: number;

	@Column({ type: 'int' })
	weeklyHours: number;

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
