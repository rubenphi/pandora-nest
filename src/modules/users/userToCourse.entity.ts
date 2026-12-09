import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	JoinTable,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Course } from '../courses/course.entity';
import { Area } from '../areas/area.entity';
import { User } from './user.entity';
import { Institute } from '../institutes/institute.entity';

/** Estado de matrícula del estudiante en un curso/año (plan 03). */
export enum EnrollmentStatus {
	MATRICULADO = 'MATRICULADO',
	RETIRADO = 'RETIRADO',
	DESERTOR = 'DESERTOR',
	EGRESADO = 'EGRESADO',
}

@Entity()
export class UserToCourse {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false })
	year: number;
	@Column({ nullable: false })
	rol: string;
	@Column({ default: true })
	active: boolean;

	@Column({
		type: 'simple-enum',
		enum: EnrollmentStatus,
		default: EnrollmentStatus.MATRICULADO,
	})
	enrollmentStatus: EnrollmentStatus;
	@ManyToOne(() => Course, (course) => course.users)
	@JoinColumn({ name: 'courseId' })
	course: Course;
	@ManyToOne(() => User, (user) => user.courses)
	@JoinColumn({ name: 'userId' })
	user: User;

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
