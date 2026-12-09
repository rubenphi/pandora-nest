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

import { Group } from 'src/modules/groups/group.entity';
import { Lesson } from 'src/modules/lessons/lesson.entity';
import { Area } from 'src/modules/areas/area.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { Institute } from '../institutes/institute.entity';
import { Sede } from '../sedes/sede.entity';
import { CourseAreaTeacher } from './course-area-teacher.entity';
import { CourseArea } from './course-area.entity'; // New import
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';

@Entity()
export class Course {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false })
	name: string;
	@ManyToOne(() => Institute, (institute) => institute.courses)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;
	@ManyToOne(() => Sede, (sede) => sede.courses, { nullable: false })
	@JoinColumn({ name: 'sedeId' })
	sede: Sede;
	@ManyToOne(
		() => EducationGradeLevel,
		(gradeLevel) => gradeLevel.courses,
		{ nullable: false },
	)
	@JoinColumn({ name: 'educationGradeLevelId' })
	educationGradeLevel: EducationGradeLevel;
	@Column({ nullable: false })
	exist: boolean;
	@OneToMany(() => Group, (group) => group.course)
	groups: Group[];
	@OneToMany(() => Lesson, (lesson) => lesson.course)
	lessons: Lesson[];
	@OneToMany(() => UserToCourse, (userToCourse) => userToCourse.course)
	users: UserToCourse[];
	@OneToMany(
		() => CourseAreaTeacher,
		(courseAreaTeacher) => courseAreaTeacher.course,
	)
	courseAreaTeachers: CourseAreaTeacher[];
	@OneToMany(() => CourseArea, (courseArea) => courseArea.course) // New relation
	courseAreas: CourseArea[];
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
