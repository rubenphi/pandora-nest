import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';

import { Course } from './course.entity';
import { Area } from '../areas/area.entity';
import { Group } from '../groups/group.entity';
import { Lesson } from '../lessons/lesson.entity';
import {
	CreateCourseDto,
	UpdateCourseDto,
	QueryCourseDto,
	QueryCourseAreaDto,
	UpdateCourseAreaTeacherDto,
	UpdateCourseAreaWeeklyHoursDto,
} from './dto';
import { AssignAreaToCourseDto } from './dto/assign-area-to-course.dto'; // New import
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { isGlobalAdmin, resolveUserInstituteId } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { AddUserToCourseDto } from './dto/add-user.dto';
import { EnrollmentStatus, UserToCourse } from '../users/userToCourse.entity';
import { RemoveUserFromCourseDto } from './dto/remove-users.dto';
import { QueryUsersOfCourseDto } from './dto/query-user.dto';
import { UserToGroup } from '../users/userToGroup.entity';
import { CourseAreaTeacher } from './course-area-teacher.entity';
import { AssignAreaTeacherDto } from './dto/assign-area-teacher.dto';
import { CourseArea } from './course-area.entity'; // New import
import { CourseAreaWeeklyHours } from './course-area-weekly-hours.entity';
import { invalidateAllowedCoursesCache } from 'src/common/cache/request-cache.util';
import { CourseAccessService } from 'src/common/authorization/course-access.service';
import { Sede } from '../sedes/sede.entity';
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';

@Injectable()
export class CoursesService {
	constructor(
		@InjectRepository(Course)
		private readonly courseRepository: Repository<Course>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepository: Repository<UserToCourse>,
		@InjectRepository(UserToGroup)
		private readonly userToGroupRepository: Repository<UserToGroup>,
		@InjectRepository(Area)
		private readonly areaRepository: Repository<Area>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(Sede)
		private readonly sedeRepository: Repository<Sede>,
		@InjectRepository(CourseAreaTeacher)
		private readonly courseAreaTeacherRepository: Repository<CourseAreaTeacher>,
		@InjectRepository(CourseArea) // New repository injection
		private readonly courseAreaRepository: Repository<CourseArea>,
		@InjectRepository(CourseAreaWeeklyHours)
		private readonly courseAreaWeeklyHoursRepository: Repository<CourseAreaWeeklyHours>,
		@InjectRepository(EducationGradeLevel)
		private readonly educationGradeLevelRepository: Repository<EducationGradeLevel>,
		private readonly courseAccessService: CourseAccessService,
	) {}

	private assertValidWeeklyHours(weeklyHours: number): void {
		if (!Number.isInteger(weeklyHours) || weeklyHours < 1 || weeklyHours > 40) {
			throw new BadRequestException(
				'La intensidad horaria semanal (IHS) debe ser un entero entre 1 y 40',
			);
		}
	}

	private assertValidIhsYear(year: number | undefined): void {
		if (year === undefined || year === null || !Number.isInteger(Number(year))) {
			throw new BadRequestException(
				'Debe indicar el año lectivo de la intensidad horaria semanal',
			);
		}
	}

	private async getEducationGradeLevelOrFail(
		educationGradeLevelId: number,
	): Promise<EducationGradeLevel> {
		const gradeLevel = await this.educationGradeLevelRepository.findOne({
			where: { id: educationGradeLevelId, exist: true },
			relations: ['educationLevel'],
		});
		if (!gradeLevel) {
			throw new NotFoundException('Education grade level not found');
		}
		return gradeLevel;
	}

	private async setWeeklyHours(
		courseId: number,
		areaId: number,
		year: number,
		weeklyHours: number | null,
	): Promise<void> {
		const existing = await this.courseAreaWeeklyHoursRepository.findOne({
			where: { course: { id: courseId }, area: { id: areaId }, year },
		});

		if (weeklyHours === null) {
			if (existing) await this.courseAreaWeeklyHoursRepository.remove(existing);
			return;
		}

		if (existing) {
			existing.weeklyHours = weeklyHours;
			await this.courseAreaWeeklyHoursRepository.save(existing);
			return;
		}

		const row = this.courseAreaWeeklyHoursRepository.create({
			course: { id: courseId } as Course,
			area: { id: areaId } as Area,
			year,
			weeklyHours,
		});
		await this.courseAreaWeeklyHoursRepository.save(row);
	}

	private async assertCanManageCourseAreas(id: number, user: User): Promise<Course> {
		const course: Course = await this.courseRepository
			.findOneOrFail({ where: { id }, relations: ['institute'] })
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to manage areas of this course',
			);
		}
		return course;
	}

	private async isTeacherAssignedToCourse(
		userId: number,
		courseId: number,
		year?: number,
	): Promise<boolean> {
		const where: any =
			year !== undefined && year !== null
				? [
						{ teacher: { id: userId }, course: { id: courseId }, year, active: true },
						{
							teacher: { id: userId },
							course: { id: courseId },
							year: IsNull(),
							active: true,
						},
					]
				: { teacher: { id: userId }, course: { id: courseId }, active: true };
		const count = await this.courseAreaTeacherRepository.count({ where });
		return count > 0;
	}

	private async canAccessCourseAsStudentOrTeacher(
		user: User,
		courseId: number,
		year?: number,
	): Promise<boolean> {
		if (this.courseAccessService?.isStaff && this.courseAccessService.isStaff(user)) {
			return true;
		}
		const enrolled = await this.userToCourseRepository.count({
			where: { user: { id: user.id }, course: { id: courseId }, active: true },
		});
		if (enrolled > 0) return true;
		if (user.rol === Role.Teacher) {
			return this.isTeacherAssignedToCourse(user.id, courseId, year);
		}
		return false;
	}

	async getCourseAreasTeachers(
		id: number,
		user: User,
		year?: number,
	): Promise<CourseAreaTeacher[]> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to see areas of this course',
			);
		}

		const where: any =
			year !== undefined && year !== null
				? [
						{ course: { id }, year },
						{ course: { id }, year: IsNull() },
					]
				: { course: { id } };

		return await this.courseAreaTeacherRepository.find({
			where,
			relations: ['area', 'teacher'],
		});
	}

	async assignAreaTeacher(
		id: number,
		assignDto: AssignAreaTeacherDto,
		user: User,
	): Promise<CourseAreaTeacher> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute', 'courseAreas.area'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to assign areas to this course',
			);
		}

		const area = await this.areaRepository.findOneBy({ id: assignDto.areaId });
		if (!area) {
			throw new NotFoundException('Area not found');
		}

		// Ensure area is linked to course
		if (!course.courseAreas.find((a) => a.area.id === area.id && a.active)) {
			course.courseAreas.push(
				this.courseAreaRepository.create({
					course,
					area,
					start_date: new Date(),
					end_date: null,
					active: true,
				}) as CourseArea,
			);
			await this.courseRepository.save(course);
		}

		let teacher = null;
		if (assignDto.teacherId) {
			teacher = await this.userRepository.findOneBy({
				id: assignDto.teacherId,
			});
			if (!teacher) {
				throw new NotFoundException('Teacher not found');
			}
		}

		const requestedActive =
			assignDto.active !== undefined ? assignDto.active : true;
		const requestedYear = assignDto.year;

		if (requestedYear !== undefined && requestedYear !== null) {
			const yearAssignment = await this.courseAreaTeacherRepository.findOne({
				where: {
					course: { id },
					area: { id: assignDto.areaId },
					year: requestedYear,
				},
				relations: ['teacher', 'area', 'course'],
			});

			if (yearAssignment) {
				yearAssignment.teacher = teacher;
				yearAssignment.active = requestedActive;
				yearAssignment.year = requestedYear;
				const saved = await this.courseAreaTeacherRepository.save(yearAssignment);
				invalidateAllowedCoursesCache(teacher?.id);
				return saved;
			}

			const newYearAssignment = this.courseAreaTeacherRepository.create({
				course,
				area,
				teacher,
				active: requestedActive,
				year: requestedYear,
			});

			const saved = await this.courseAreaTeacherRepository.save(newYearAssignment);
			invalidateAllowedCoursesCache(teacher?.id);
			return saved;
		}

		const assignmentWhere: any = {
			course: { id },
			area: { id: assignDto.areaId },
			active: true,
		};
		if (assignDto.teacherId) {
			assignmentWhere.teacher = { id: assignDto.teacherId };
		}

		const assignment = await this.courseAreaTeacherRepository.findOne({
			where: assignmentWhere,
			relations: ['teacher', 'area', 'course'],
		});
		if (assignment) {
			assignment.teacher = teacher;
			assignment.active = requestedActive;
			const saved = await this.courseAreaTeacherRepository.save(assignment);
			invalidateAllowedCoursesCache(teacher?.id);
			return saved;
		}

		// If an assignment exists for this course+area in a different year, reuse it
		// when no year is provided, to avoid creating duplicate rows from legacy clients.
		const legacyAssignment = await this.courseAreaTeacherRepository.findOne({
			where: { course: { id }, area: { id: assignDto.areaId } },
			order: { id: 'DESC' },
			relations: ['teacher', 'area', 'course'],
		});
		if (legacyAssignment) {
			legacyAssignment.teacher = teacher;
			legacyAssignment.active = requestedActive;
			const saved = await this.courseAreaTeacherRepository.save(legacyAssignment);
			invalidateAllowedCoursesCache(teacher?.id);
			return saved;
		}

		const newAssignment = this.courseAreaTeacherRepository.create({
			course,
			area,
			teacher,
			active: requestedActive,
		});

		const saved = await this.courseAreaTeacherRepository.save(newAssignment);
		invalidateAllowedCoursesCache(teacher?.id);
		return saved;
	}

	async deleteAreaTeacher(
		id: number,
		areaId: number,
		user: User,
	): Promise<void> {
		const assignment = await this.courseAreaTeacherRepository.findOneOrFail({
			where: { course: { id }, area: { id: areaId } },
			relations: ['course', 'course.institute'],
		});

		if (
			!isGlobalAdmin(user) &&
			user.institute.id !== assignment.course.institute.id
		) {
			throw new ForbiddenException(
				'You are not allowed to delete this assignment',
			);
		}

		await this.courseAreaTeacherRepository.remove(assignment);
		invalidateAllowedCoursesCache();
	}

	async updateCourseAreaTeacher(
		assignmentId: number,
		updateDto: UpdateCourseAreaTeacherDto,
		user: User,
	): Promise<CourseAreaTeacher> {
		const assignment = await this.courseAreaTeacherRepository.findOneOrFail({
			where: { id: assignmentId },
			relations: ['course', 'course.institute'],
		});

		if (
			!isGlobalAdmin(user) &&
			user.institute.id !== assignment.course.institute.id
		) {
			throw new ForbiddenException(
				'You are not allowed to update this assignment',
			);
		}

		if (updateDto.active !== undefined) {
			assignment.active = updateDto.active;
		}

		if (updateDto.teacherId !== undefined) {
			if (updateDto.teacherId === null) {
				assignment.teacher = null;
			} else {
				const teacher = await this.userRepository.findOneBy({
					id: updateDto.teacherId,
				});
				if (!teacher) {
					throw new NotFoundException('Teacher not found');
				}
				assignment.teacher = teacher;
			}
		}

		const saved = await this.courseAreaTeacherRepository.save(assignment);
		invalidateAllowedCoursesCache();
		return saved;
	}

	async getTeacherAssignments(
		teacherId: number,
		user: User,
		year?: number,
	): Promise<CourseAreaTeacher[]> {
		// Ensure the requesting user is either an Admin/Director/Coordinator
		// or the teacher themselves.
		if (
			!isGlobalAdmin(user) &&
			user.rol !== Role.Director &&
			user.rol !== Role.Coordinator &&
			user.id !== teacherId
		) {
			throw new ForbiddenException(
				'You are not allowed to see these assignments',
			);
		}

		const where: any =
			year !== undefined && year !== null
				? [
						{ teacher: { id: teacherId }, year },
						{ teacher: { id: teacherId }, year: IsNull() },
					]
				: { teacher: { id: teacherId } };

		const rows = await this.courseAreaTeacherRepository.find({
			where,
			relations: ['area', 'course', 'course.institute'],
		});
		const effectiveInstId = user?.institute?.id ? Number(user.institute.id) : null;
		if (effectiveInstId) {
			return rows.filter(
				(r) => Number(r.course?.institute?.id) === effectiveInstId,
			);
		}
		return rows;
	}

	async getCourses(queryCourse: QueryCourseDto, user: User): Promise<Course[]> {
		const relations = [
			'institute',
			'sede',
			'educationGradeLevel',
			'educationGradeLevel.educationLevel',
			'courseAreas',
			'courseAreas.area',
		];
		if (queryCourse) {
			const effectiveInstId = resolveUserInstituteId(user, queryCourse.instituteId);
			const where: any = {
				institute: {
					id: effectiveInstId,
				},
			};
			if (queryCourse.name) where.name = queryCourse.name;
			if (queryCourse.exist !== undefined) where.exist = queryCourse.exist;
			if (queryCourse.sedeId !== undefined) where.sede = { id: queryCourse.sedeId };
			if (queryCourse.educationGradeLevelId !== undefined)
				where.educationGradeLevel = { id: queryCourse.educationGradeLevelId };
			return await this.courseRepository.find({
				where,
				relations,
			});
		} else {
			return await this.courseRepository.find({ relations });
		}
	}
	async getCourse(id: number, user: User): Promise<Course> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: [
					'institute',
					'sede',
					'educationGradeLevel',
					'educationGradeLevel.educationLevel',
				],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException('You are not allowed to see a course');
		}

		return course;
	}
	async createCourse(courseDto: CreateCourseDto, user: User): Promise<Course> {
		if (
			!isGlobalAdmin(user) &&
			user.institute.id !== courseDto.instituteId
		) {
			throw new ForbiddenException('You are not allowed to create this course');
		}
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id: courseDto.instituteId },
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});

		let sede: Sede | null = null;
		if (courseDto.sedeId !== undefined && courseDto.sedeId !== null) {
			sede = await this.sedeRepository.findOne({
				where: { id: courseDto.sedeId },
				relations: ['institute'],
			});
			if (!sede) {
				throw new NotFoundException('Sede not found');
			}
			if (sede.institute?.id !== institute.id) {
				throw new BadRequestException(
					'The sede does not belong to the selected institute',
				);
			}
		} else {
			sede = await this.sedeRepository.findOne({
				where: { institute: { id: institute.id }, exist: true },
				relations: ['institute'],
				order: { id: 'ASC' },
			});
		}
		if (!sede) {
			throw new BadRequestException('The institute must have at least one sede');
		}

		const educationGradeLevel = await this.getEducationGradeLevelOrFail(
			courseDto.educationGradeLevelId,
		);

		const trimmedName = courseDto.name ? courseDto.name.trim() : '';
		if (!trimmedName) {
			throw new BadRequestException('Course name cannot be empty');
		}

		// Prevenir cursos duplicados con el mismo nombre en la misma sede
		const existingCourse = await this.courseRepository
			.createQueryBuilder('course')
			.leftJoin('course.sede', 'sede')
			.leftJoinAndSelect('course.educationGradeLevel', 'educationGradeLevel')
			.leftJoinAndSelect('educationGradeLevel.educationLevel', 'educationLevel')
			.where('sede.id = :sedeId', {
				sedeId: sede.id,
			})
			.andWhere('LOWER(TRIM(course.name)) = LOWER(:name)', {
				name: trimmedName,
			})
			.getOne();

		if (existingCourse) {
			if (!existingCourse.exist && courseDto.exist) {
				existingCourse.exist = true;
				existingCourse.educationGradeLevel = educationGradeLevel;
				return await this.courseRepository.save(existingCourse);
			}
			return existingCourse;
		}

		const course: Course = this.courseRepository.create({
			name: trimmedName,
			institute,
			sede,
			educationGradeLevel,
			exist: courseDto.exist,
		});
		return await this.courseRepository.save(course);
	}
	async updateCourse(
		id: number,
		courseDto: UpdateCourseDto,
		user: User,
	): Promise<Course> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: [
					'institute',
					'sede',
					'educationGradeLevel',
					'educationGradeLevel.educationLevel',
				],
			})
			.catch(() => {
				throw new NotFoundException(
					'The course you want to update does not exist',
				);
			});

		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException('You are not allowed to update this course');
		}

		let institute: Institute = course.institute;
		let sede: Sede = course.sede;

		if (
			courseDto.instituteId !== undefined &&
			courseDto.instituteId !== institute.id
		) {
			institute = await this.instituteRepository
				.findOneOrFail({ where: { id: courseDto.instituteId } })
				.catch(() => {
					throw new NotFoundException('Institute not found');
				});
			if (!isGlobalAdmin(user) && user.institute.id !== institute.id) {
				throw new ForbiddenException(
					'You are not allowed to update this course',
				);
			}
		}

		if (courseDto.sedeId !== undefined && courseDto.sedeId !== sede?.id) {
			sede = await this.sedeRepository.findOne({
				where: { id: courseDto.sedeId },
				relations: ['institute'],
			});
			if (!sede) {
				throw new NotFoundException('Sede not found');
			}
			if (courseDto.instituteId === undefined) {
				institute = sede.institute;
			} else if (sede.institute?.id !== institute.id) {
				throw new BadRequestException(
					'The sede does not belong to the selected institute',
				);
			}
		}

		if (!sede) {
			throw new BadRequestException('The course must belong to a sede');
		}
		if (courseDto.name !== undefined) course.name = courseDto.name;
		if (courseDto.exist !== undefined) course.exist = courseDto.exist;
		if (courseDto.educationGradeLevelId !== undefined) {
			course.educationGradeLevel = await this.getEducationGradeLevelOrFail(
				courseDto.educationGradeLevelId,
			);
		}
		course.institute = institute;
		course.sede = sede;

		return this.courseRepository.save(course);
	}

	async deleteCourse(id: number): Promise<void> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
			})
			.catch(() => {
				throw new NotFoundException(
					'The course you want to delete does not exist',
				);
			});
		this.courseRepository.remove(course);
	}

	async addAreaToCourse(
		id: number,
		assignAreaDtos: AssignAreaToCourseDto[], // Changed parameter type
		user: User,
	): Promise<CourseArea[]> {
		// Changed return type
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'], // 'areas' relation is no longer needed here
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to add areas to this course',
			);
		}

		const createdCourseAreas: CourseArea[] = [];

		for (const assignDto of assignAreaDtos) {
			const area = await this.areaRepository.findOneBy({
				id: assignDto.areaId,
			});
			if (!area) {
				throw new NotFoundException(
					`Area with ID ${assignDto.areaId} not found`,
				);
			}

			const existingCourseArea = await this.courseAreaRepository.findOne({
				where: {
					course: { id: course.id },
					area: { id: area.id },
				},
			});

			if (existingCourseArea) {
				existingCourseArea.start_date =
					assignDto.start_date ?? existingCourseArea.start_date;
				existingCourseArea.end_date =
					assignDto.end_date !== undefined
						? assignDto.end_date
						: existingCourseArea.end_date;
				existingCourseArea.active =
					assignDto.active !== undefined ? assignDto.active : true;
				const saved = await this.courseAreaRepository.save(existingCourseArea);

				if (assignDto.weeklyHours !== undefined) {
					this.assertValidWeeklyHours(assignDto.weeklyHours);
					this.assertValidIhsYear(assignDto.year);
					await this.setWeeklyHours(
						course.id,
						area.id,
						Number(assignDto.year),
						assignDto.weeklyHours,
					);
				}

				createdCourseAreas.push(saved);
				continue;
			}

			const courseArea = this.courseAreaRepository.create({
				course,
				area,
				start_date: assignDto.start_date,
				end_date: assignDto.end_date,
				active: assignDto.active !== undefined ? assignDto.active : true,
			});
			const saved = await this.courseAreaRepository.save(courseArea);

			if (assignDto.weeklyHours !== undefined) {
				this.assertValidWeeklyHours(assignDto.weeklyHours);
				this.assertValidIhsYear(assignDto.year);
				await this.setWeeklyHours(
					course.id,
					area.id,
					Number(assignDto.year),
					assignDto.weeklyHours,
				);
			}

			createdCourseAreas.push(saved);
		}

		return createdCourseAreas;
	}

	async deleteAreaFromCourse(
		id: number,
		areaIdsToDelete: number[], // Assuming a simple array of area IDs for deletion
		user: User,
	): Promise<void> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to delete areas from this course',
			);
		}

		for (const areaId of areaIdsToDelete) {
			const courseArea = await this.courseAreaRepository.findOne({
				where: {
					course: { id: course.id },
					area: { id: areaId },
				},
			});

			if (courseArea) {
				// Soft unlink to preserve historical references; hide by setting inactive/end_date.
				courseArea.active = false;
				if (!courseArea.end_date) {
					courseArea.end_date = new Date();
				}
				await this.courseAreaRepository.save(courseArea);
			}
		}
	}

	private async assertCanViewCourseAreas(
		id: number,
		user: User,
		year?: number,
	): Promise<void> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to see areas of this course',
			);
		}
		if (user.rol === Role.Student || user.rol === Role.Teacher) {
			const allowed = await this.canAccessCourseAsStudentOrTeacher(
				user,
				id,
				year,
			);
			if (!allowed) {
				throw new ForbiddenException(
					'You are not allowed to see areas of this course',
				);
			}
		}
	}

	async getAreasByCourse(
		id: number,
		user: User,
		query: QueryCourseAreaDto,
	): Promise<Area[]> {
		await this.assertCanViewCourseAreas(id, user, query.year);

		const year = query.year !== undefined ? Number(query.year) : undefined;
		const where: any = { course: { id } };
		if (query.active !== undefined && (year === undefined || Number.isNaN(year))) {
			where.active = query.active;
		}

		const courseAreas = await this.courseAreaRepository.find({
			where,
			relations: ['area'],
		});

		const filtered = courseAreas.filter((ca) => {
			if (year === undefined || Number.isNaN(year)) {
				return query.active === undefined ? true : ca.active === query.active;
			}
			const startYear = ca.start_date
				? new Date(ca.start_date).getFullYear()
				: undefined;
			const endYear = ca.end_date ? new Date(ca.end_date).getFullYear() : undefined;
			if (startYear !== undefined && year < startYear) return false;
			if (endYear !== undefined && year > endYear) return false;
			return true;
		});

		const unique = new Map<number, Area>();
		for (const ca of filtered) {
			if (ca.area?.id) unique.set(ca.area.id, ca.area);
		}
		return Array.from(unique.values());
	}

	async getWeeklyHoursByCourse(
		id: number,
		user: User,
		year?: number,
	): Promise<Array<{ areaId: number; weeklyHours: number }>> {
		await this.assertCanViewCourseAreas(id, user, year);

		const where: any = { course: { id } };
		if (year !== undefined && year !== null && Number.isInteger(Number(year))) {
			where.year = Number(year);
		}

		const rows = await this.courseAreaWeeklyHoursRepository.find({
			where,
			relations: ['area'],
		});
		return rows
			.filter((row) => row.area?.id)
			.map((row) => ({ areaId: row.area.id, weeklyHours: row.weeklyHours }));
	}

	async updateWeeklyHours(
		id: number,
		areaId: number,
		dto: UpdateCourseAreaWeeklyHoursDto,
		user: User,
	): Promise<{ courseId: number; areaId: number; year: number; weeklyHours: number | null }> {
		const course = await this.assertCanManageCourseAreas(id, user);
		const area = await this.areaRepository.findOneBy({ id: areaId });
		if (!area) {
			throw new NotFoundException(`Area with ID ${areaId} not found`);
		}
		const assignment = await this.courseAreaRepository.findOne({
			where: { course: { id: course.id }, area: { id: area.id } },
		});
		if (!assignment) {
			throw new NotFoundException('Area is not assigned to this course');
		}

		this.assertValidIhsYear(dto.year);
		const weeklyHours = dto.weeklyHours === undefined ? null : dto.weeklyHours;
		if (weeklyHours !== null) this.assertValidWeeklyHours(weeklyHours);

		await this.setWeeklyHours(course.id, area.id, Number(dto.year), weeklyHours);
		return { courseId: course.id, areaId: area.id, year: Number(dto.year), weeklyHours };
	}

	async getLessonsByCourse(id: number, user: User): Promise<Lesson[]> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['lessons', 'institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to see lessons of this course',
			);
		}
		if (user.rol === Role.Student || user.rol === Role.Teacher) {
			const allowed = await this.canAccessCourseAsStudentOrTeacher(user, id);
			if (!allowed) {
				throw new ForbiddenException(
					'You are not allowed to see lessons of this course',
				);
			}
		}

		return course.lessons;
	}

	async getGroupsByCourse(
		id: number,
		year: number,
		user: User,
		active: boolean
	): Promise<Group[]> {
		const course: Course = await this.courseRepository 
			.findOneOrFail({
				where: { id },
				relations: [
					'groups',
					'institute',
					'groups.usersToGroup',
					'groups.usersToGroup.user',
				],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException( 
				'You are not allowed to see groups of this course',
			);
		}
		if (user.rol === Role.Student || user.rol === Role.Teacher) {
			const allowed = await this.canAccessCourseAsStudentOrTeacher(user, id, year);
			if (!allowed) {
				throw new ForbiddenException(
					'You are not allowed to see groups of this course',
				);
			}
		} 
		console.log(year);
		

		// Filter groups by year if year parameter is provided 
		if (year) {
			course.groups = course.groups.filter((group) => group.year === Number(year));
		}

		if (active === true) {
			course.groups = course.groups.filter(
				(group) =>
					(group.active == true ||
						(group.active as any) === 1 ||
						(group.active as any) === 'true') &&
					group.exist !== false,
			);
		} else if (active === false) {
			course.groups = course.groups.filter(
				(group) =>
					(!group.active ||
						(group.active as any) === 0 ||
						(group.active as any) === 'false') ||
					group.exist === false,
			);
		}

		// Filter usersToGroup within each group to only keep active members matching the year
		course.groups.forEach((group) => {
			if (group.usersToGroup) {
				group.usersToGroup = group.usersToGroup.filter((utg) => {
					const isActive =
						utg.active == true ||
						(utg.active as any) === 1 ||
						(utg.active as any) === 'true';
					const matchesYear = year ? utg.year === Number(year) : true;
					return isActive && matchesYear;
				});
			}
		});

		return course.groups;
	}

	async getUsersByCourse(
		id: number,
		user: User,
		queryUser: QueryUsersOfCourseDto,
	): Promise<UserToCourse[]> {
		const course: Course = await this.courseRepository.findOneOrFail({
			where: { id },
			relations: ['institute'],
		});
		const users: UserToCourse[] = await this.userToCourseRepository.find({
			where: { course: { id }, year: queryUser.year, active: queryUser.active },
			relations: ['user'],
		});

		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException('You are not allowed to see this course');
		}
		if (user.rol === Role.Student || user.rol === Role.Teacher) {
			const allowed = await this.canAccessCourseAsStudentOrTeacher(
				user,
				id,
				queryUser.year,
			);
			if (!allowed) {
				throw new ForbiddenException('You are not allowed to see this course');
			}
		}
		return users;
	}

	async getUsersWhithoutGroup(
		id: number,
		user: User,
		queryUser: QueryUsersOfCourseDto,
	): Promise<UserToCourse[]> {
		const course: Course = await this.courseRepository.findOneOrFail({
			where: { id },
			relations: ['institute', 'groups'],
		});

		// Verificar permisos
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException('You are not allowed to see this course');
		}
		if (user.rol === Role.Student || user.rol === Role.Teacher) {
			const allowed = await this.canAccessCourseAsStudentOrTeacher(
				user,
				id,
				queryUser.year,
			);
			if (!allowed) {
				throw new ForbiddenException('You are not allowed to see this course');
			}
		}

		// Subquery para obtener usuarios que están en grupos activos en el mismo año
		const subQuery = this.userToGroupRepository
			.createQueryBuilder('userToGroup')
			.select('userToGroup.userId')
			.innerJoin('userToGroup.group', 'group')
			.where('group.courseId = :courseId', { courseId: id })
			.andWhere('userToGroup.year = :year', { year: queryUser.year })
			.andWhere('userToGroup.active = true')
			.andWhere('group.active = true')
			.andWhere('group.exist = true');

		// Query principal para obtener los usuarios sin grupo
		const usersWhitoutGroupInSameYear = await this.userToCourseRepository
			.createQueryBuilder('userToCourse')
			.innerJoinAndSelect('userToCourse.user', 'user')
			.where('userToCourse.courseId = :courseId', { courseId: id })
			.andWhere('userToCourse.year = :year', { year: queryUser.year })
			.andWhere('userToCourse.active = true')
			.andWhere(`userToCourse.userId NOT IN (${subQuery.getQuery()})`)
			.setParameters(subQuery.getParameters())
			.getMany();

		return usersWhitoutGroupInSameYear;
	}

	async addUserToCourse(
		id: number,
		usersToAdd: AddUserToCourseDto[],
		user: User,
	) {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to add users to this course',
			);
		}

		// Process each user assignment individually
		for (const userToAdd of usersToAdd) {
			// Check if the user is already in the target course for that year
			const existingAssignment = await this.userToCourseRepository.findOne({
				where: {
					user: { id: userToAdd.userId },
					course: { id },
					year: userToAdd.year,
				},
			});

			if (existingAssignment) {
				// Update the existing assignment
				existingAssignment.active = userToAdd.active;
				existingAssignment.rol = userToAdd.rol;
				if (userToAdd.active) {
					existingAssignment.enrollmentStatus = EnrollmentStatus.MATRICULADO;
				}
				await this.userToCourseRepository.save(existingAssignment);
			} else {
				// Create a new assignment
				const userToAssign = await this.userRepository.findOneBy({
					id: userToAdd.userId,
				});
				if (!userToAssign) {
					// Skip this user if not found
					continue;
				}
				const newAssignment = this.userToCourseRepository.create({
					user: userToAssign,
					course,
					rol: userToAdd.rol,
					year: userToAdd.year,
					active: userToAdd.active,
				});
				await this.userToCourseRepository.save(newAssignment);
			}
			invalidateAllowedCoursesCache(userToAdd.userId);
		}

		// Return a success message or the updated list of assignments if needed
		return { message: 'User assignments updated successfully.' };
	}
	async removeUserFromCourse(
		id: number,
		userToRemove: RemoveUserFromCourseDto,
		user: User,
	): Promise<UserToCourse> {
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== course.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to delete users to this course',
			);
		}

		const userToDelete: User = await this.userRepository
			.findOneOrFail({
				where: { id: userToRemove.userIdToRemove },
			})
			.catch(() => {
				throw new NotFoundException('User not found');
			});

		const userToDeleteFromCourse: UserToCourse =
			await this.userToCourseRepository.findOneOrFail({
				where: {
					user: { id: userToDelete.id },
					course: { id: course.id },
					year: userToRemove.year,
				},
			});

		await this.userToCourseRepository.remove(userToDeleteFromCourse);
		invalidateAllowedCoursesCache(userToDelete.id);

		return userToDeleteFromCourse;
	}
}
