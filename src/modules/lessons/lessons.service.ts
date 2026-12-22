import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	InternalServerErrorException,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository, ILike, In } from 'typeorm';

import { CreateLessonDto, UpdateLessonDto, QueryLessonDto } from './dto';
import { Lesson } from './lesson.entity';
import { Course } from '../courses/course.entity';
import { Area } from '../areas/area.entity';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { isGlobalAdmin, isSuperAdmin, resolveUserInstituteId } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { Period } from '../periods/period.entity';
import { ActivitiesService } from '../activities/activities.service';
import { QuizzesService } from '../quizzes/quizzes.service';
import { MaterialsService } from '../materials/materials.service';
import { ContentType } from '../lesson-items/lesson-item.entity';
import { LessonItem } from '../lesson-items/lesson-item.entity';
import { Quiz } from '../quizzes/quiz.entity';
import { Question } from '../questions/question.entity';
import { Option } from '../options/option.entity';
import { Material } from '../materials/material.entity';
import { Activity } from '../activities/activity.entity';
import { CourseAccessService } from 'src/common/authorization/course-access.service';
import { UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { allowedCourseIdsCache } from 'src/common/cache/request-cache.util';

@Injectable()
export class LessonsService {
	constructor(
		@InjectRepository(Lesson)
		private readonly lessonRepository: Repository<Lesson>,
		@InjectRepository(Course)
		private readonly courseRepository: Repository<Course>,
		@InjectRepository(Area)
		private readonly areaRepository: Repository<Area>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(Period)
		private readonly periodRepository: Repository<Period>,
		@InjectRepository(Question)
		private readonly questionRepository: Repository<Question>,
		@InjectRepository(Option)
		private readonly optionRepository: Repository<Option>,
		private readonly activitiesService: ActivitiesService,
		private readonly quizzesService: QuizzesService,
		private readonly materialsService: MaterialsService,
		private readonly courseAccessService: CourseAccessService,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepository: Repository<UserToCourse>,
		@InjectRepository(CourseAreaTeacher)
		private readonly courseAreaTeacherRepository: Repository<CourseAreaTeacher>,
		@InjectRepository(Material)
		private readonly materialRepository: Repository<Material>,
		@InjectRepository(Activity)
		private readonly activityRepository: Repository<Activity>,
		@InjectRepository(Quiz)
		private readonly quizRepository: Repository<Quiz>,
	) {}

	private async getAllowedCourseIds(user: User): Promise<number[] | null> {
		if (this.courseAccessService.isStaff(user)) return null;
		const cacheKey = `${user.id}:${user.rol}`;
		const cached = allowedCourseIdsCache.get(cacheKey);
		if (cached !== undefined) return cached;

		const userCourseRows = await this.userToCourseRepository
			.createQueryBuilder('utc')
			.select('utc.courseId', 'courseId')
			.where('utc.userId = :userId', { userId: user.id })
			.andWhere('utc.active = :active', { active: true })
			.getRawMany<{ courseId: number }>();

		const ids = new Set(
			userCourseRows
				.map((r) => Number(r.courseId))
				.filter((id) => Number.isFinite(id) && id > 0),
		);

		if (user.rol === Role.Teacher) {
			const assignmentRows = await this.courseAreaTeacherRepository
				.createQueryBuilder('cat')
				.select('cat.courseId', 'courseId')
				.where('cat.teacherId = :teacherId', { teacherId: user.id })
				.andWhere('cat.active = :active', { active: true })
				.getRawMany<{ courseId: number }>();

			for (const row of assignmentRows) {
				const courseId = Number(row.courseId);
				if (Number.isFinite(courseId) && courseId > 0) {
					ids.add(courseId);
				}
			}
		}

		const result = Array.from(ids);
		allowedCourseIdsCache.set(cacheKey, result);
		return result;
	}

	async getLessons(queryLesson: QueryLessonDto, user: User): Promise<Lesson[]> {
		const allowedCourseIds = await this.getAllowedCourseIds(user);
		if (allowedCourseIds !== null) {
			if (allowedCourseIds.length === 0) {
				return [];
			}
			if (
				queryLesson?.courseId &&
				!allowedCourseIds.includes(queryLesson.courseId)
			) {
				return [];
			}
		}

		const effectiveInstId = resolveUserInstituteId(user, queryLesson?.instituteId);
		const qb = this.lessonRepository
			.createQueryBuilder('lesson')
			.leftJoin('lesson.course', 'course')
			.leftJoin('lesson.area', 'area')
			.leftJoin('lesson.institute', 'institute')
			.select([
				'lesson.id',
				'lesson.topic',
				'lesson.date',
				'lesson.year',
				'lesson.type',
				'lesson.exist',
				'course.id',
				'course.name',
				'area.id',
				'area.name',
				'institute.id',
			]);

		if (effectiveInstId !== undefined && effectiveInstId !== null) {
			qb.andWhere('institute.id = :instituteId', {
				instituteId: effectiveInstId,
			});
		}

		if (allowedCourseIds !== null) {
			if (queryLesson?.courseId) {
				qb.andWhere('course.id = :courseId', {
					courseId: queryLesson.courseId,
				});
			} else {
				qb.andWhere('course.id IN (:...allowedCourseIds)', {
					allowedCourseIds,
				});
			}
		} else if (queryLesson?.courseId) {
			qb.andWhere('course.id = :courseId', {
				courseId: queryLesson.courseId,
			});
		}

		if (queryLesson?.year !== undefined) {
			qb.andWhere('lesson.year = :year', { year: queryLesson.year });
		}
		if (queryLesson?.areaId !== undefined) {
			qb.andWhere('area.id = :areaId', { areaId: queryLesson.areaId });
		}
		if (queryLesson?.periodId !== undefined) {
			qb.andWhere('lesson.periodId = :periodId', {
				periodId: queryLesson.periodId,
			});
		}
		if (queryLesson?.exist !== undefined) {
			qb.andWhere('lesson.exist = :exist', { exist: queryLesson.exist });
		}
		if (queryLesson?.type) {
			qb.andWhere('lesson.type = :type', { type: queryLesson.type });
		}
		if (queryLesson?.date) {
			qb.andWhere('lesson.date = :date', { date: queryLesson.date });
		}
		if (queryLesson?.topic) {
			qb.andWhere('LOWER(lesson.topic) LIKE LOWER(:topic)', {
				topic: `%${queryLesson.topic}%`,
			});
		}

		return await qb.getMany();
	}

	async getLesson(id: number, user: User): Promise<Lesson> {
		const lesson: Lesson = await this.lessonRepository
			.findOneOrFail({
				where: { id },
				relations: ['course', 'area', 'author', 'period', 'institute', 'items'],
				order: { items: { order: 'ASC' } }, // Asegura que los items estén ordenados
			})
			.catch(() => {
				throw new NotFoundException('Lesson not found');
			});

		if (!isSuperAdmin(user) && user.institute.id !== lesson.institute.id) {
			throw new ForbiddenException('You are not allowed to see this lesson');
		}
		await this.courseAccessService.assertCourseAccess(lesson.course?.id, user);

		const items = lesson.items || [];
		const quizIds = items
			.filter((i) => i.contentType === ContentType.QUIZ)
			.map((i) => i.contentId);
		const activityIds = items
			.filter((i) => i.contentType === ContentType.ACTIVITY)
			.map((i) => i.contentId);
		const materialIds = items
			.filter((i) => i.contentType === ContentType.MATERIAL)
			.map((i) => i.contentId);

		const [quizzes, activities, materials] = await Promise.all([
			quizIds.length
				? this.quizRepository.find({
						where: { id: In(quizIds) },
						relations: [
							'questions',
							'questions.options',
							'institute',
							'lesson',
							'lesson.course',
							'lesson.area',
						],
					})
				: Promise.resolve([]),
			activityIds.length
				? this.activityRepository.find({
						where: { id: In(activityIds) },
						relations: [
							'criteria',
							'lesson',
							'institute',
							'lesson.course',
							'lesson.area',
							'lesson.period',
						],
					})
				: Promise.resolve([]),
			materialIds.length
				? this.materialRepository.find({
						where: { id: In(materialIds) },
						relations: [
							'lesson',
							'lesson.course',
							'lesson.area',
							'lesson.period',
							'institute',
						],
					})
				: Promise.resolve([]),
		]);

		const quizMap = new Map(quizzes.map((q) => [q.id, q]));
		const activityMap = new Map(activities.map((a) => [a.id, a]));
		const materialMap = new Map(materials.map((m) => [m.id, m]));

		const resolvedItems = items.map((item: LessonItem) => {
			let content: any = null;
			switch (item.contentType) {
				case ContentType.QUIZ:
					content = quizMap.get(item.contentId) ?? null;
					break;
				case ContentType.ACTIVITY:
					content = activityMap.get(item.contentId) ?? null;
					break;
				case ContentType.MATERIAL:
					content = materialMap.get(item.contentId) ?? null;
					break;
				default:
					content = null;
			}
			return { ...item, content };
		});

		(lesson as any).items = resolvedItems;

		return lesson;
	}

	async createLesson(lessonDto: CreateLessonDto, user: User): Promise<Lesson> {
		if (!isSuperAdmin(user) && user.institute.id !== lessonDto.instituteId) {
			throw new ForbiddenException(
				'You are not allowed to create a lesson for this institute',
			);
		}
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id: lessonDto.instituteId },
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id: lessonDto.courseId },
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		const area: Area = await this.areaRepository
			.findOneOrFail({
				where: { id: lessonDto.areaId },
			})
			.catch(() => {
				throw new NotFoundException('Area not found');
			});
		const period: Period = await this.periodRepository
			.findOneOrFail({
				where: { id: lessonDto.periodId },
			})
			.catch(() => {
				throw new NotFoundException('Period not found');
			});

		const lesson: Lesson = await this.lessonRepository.create({
			year: lessonDto.year,
			topic: lessonDto.topic,
			date: lessonDto.date,
			institute,
			course,
			area,
			period,
			author: user,
			exist: lessonDto.exist,
		});
		return this.lessonRepository.save(lesson);
	}
	async updateLesson(
		id: number,
		lessonDto: UpdateLessonDto,
		user: User,
	): Promise<Lesson> {
		if (!isSuperAdmin(user) && user.institute.id !== lessonDto.instituteId) {
			throw new ForbiddenException('You are not allowed to update this lesson');
		}

		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id: lessonDto.instituteId },
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id: lessonDto.courseId },
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		const period: Period = await this.periodRepository
			.findOneOrFail({
				where: { id: lessonDto.periodId },
			})
			.catch(() => {
				throw new NotFoundException('Period not found');
			});
		const area: Area = await this.areaRepository
			.findOneOrFail({
				where: { id: lessonDto.areaId },
			})
			.catch(() => {
				throw new NotFoundException('Period not found');
			});
		const lesson: Lesson = await this.lessonRepository.preload({
			year: lessonDto.year,
			id: id,
			topic: lessonDto.topic,
			date: lessonDto.date,
			institute,
			course,
			area,
			period,
			exist: lessonDto.exist,
		});
		lesson.author = lesson.author ?? user;
		if (!isGlobalAdmin(user) && user.id !== lesson.author.id) {
			throw new ForbiddenException('You are not allowed to update this lesson');
		}
		if (!lesson) {
			throw new NotFoundException(
				'The lesson you want to update does not exist',
			);
		}
		return this.lessonRepository.save(lesson);
	}

	async deleteLesson(id: number, user: User): Promise<void> {
		const lesson: Lesson = await this.lessonRepository
			.findOneOrFail({
				relations: ['institute', 'author'],
				where: { id },
			})
			.catch(() => {
				throw new NotFoundException(
					'The lesson you want to delete does not exist',
				);
			});
		if (!isSuperAdmin(user) && user.institute.id !== lesson.institute.id) {
			throw new ForbiddenException('You are not allowed to delete this lesson');
		}
		if (!isGlobalAdmin(user) && user.id !== lesson.author.id) {
			throw new ForbiddenException('You are not allowed to update this lesson');
		}
		this.lessonRepository.remove(lesson);
	}

	async getQuizzesByLesson(id: number, user: User): Promise<Quiz[]> {
		const lesson: Lesson = await this.lessonRepository
			.findOneOrFail({
				where: { id },
				relations: [
					'quizzes',
					'quizzes.institute',
					'institute',
					'course',
					'quizzes.lesson',
				],
			})
			.catch(() => {
				throw new NotFoundException('Lesson not found');
			});

		if (!isSuperAdmin(user) && user.institute.id !== lesson.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to see quizzes from this lesson',
			);
		}
		await this.courseAccessService.assertCourseAccess(lesson.course?.id, user);

		return lesson.quizzes;
	}

	async getFullLessons(queryLesson: QueryLessonDto): Promise<any[]> {
		const where: any = {};

		if (queryLesson) {
			if (queryLesson.year) where.year = queryLesson.year;
			if (queryLesson.courseId) where.course = { id: queryLesson.courseId };
			if (queryLesson.areaId) where.area = { id: queryLesson.areaId };
			if (queryLesson.periodId) where.period = { id: queryLesson.periodId };
			if (queryLesson.exist !== undefined) where.exist = queryLesson.exist;
			if (queryLesson.type) where.type = queryLesson.type;
			if (queryLesson.instituteId)
				where.institute = { id: queryLesson.instituteId };
			if (queryLesson.topic) where.topic = ILike(`%${queryLesson.topic}%`);
			if (queryLesson.date) where.date = queryLesson.date;
		}

		const lessons = await this.lessonRepository.find({
			where,
			relations: ['course', 'area', 'period', 'institute'],
		});

		if (lessons.length === 0) {
			return [];
		}

		const lessonIds = lessons.map((l) => l.id);

		const [allMaterials, allActivities, allQuizzes] = await Promise.all([
			this.materialRepository.find({
				where: { lesson: { id: In(lessonIds) } },
				relations: ['lesson', 'lesson.course', 'lesson.area', 'institute'],
				order: { createdAt: 'ASC', id: 'ASC' },
			}),
			this.activityRepository.find({
				where: { lesson: { id: In(lessonIds) } },
				relations: ['criteria', 'lesson'],
			}),
			this.quizRepository.find({
				where: { lesson: { id: In(lessonIds) } },
				relations: ['lesson', 'questions', 'questions.options'],
				order: { id: 'ASC' },
			}),
		]);

		const materialsByLesson = new Map<number, Material[]>();
		for (const mat of allMaterials) {
			const lid = mat.lesson?.id;
			if (!lid) continue;
			const list = materialsByLesson.get(lid) ?? [];
			list.push(mat);
			materialsByLesson.set(lid, list);
		}

		const activitiesByLesson = new Map<number, any[]>();
		for (const act of allActivities) {
			const lid = act.lesson?.id;
			if (!lid) continue;
			const list = activitiesByLesson.get(lid) ?? [];
			list.push({
				id: act.id,
				title: act.title,
				instructions: act.instructions,
				classifications: act.classifications,
				criteria: (act.criteria || []).map((criterion) => ({
					id: criterion.id,
					description: criterion.description,
					score: criterion.score,
				})),
			});
			activitiesByLesson.set(lid, list);
		}

		const quizzesByLesson = new Map<number, Quiz[]>();
		for (const quiz of allQuizzes) {
			const lid = quiz.lesson?.id;
			if (!lid) continue;
			const list = quizzesByLesson.get(lid) ?? [];
			list.push(quiz);
			quizzesByLesson.set(lid, list);
		}

		return lessons.map((lesson) => {
			const lessonQuizzes = quizzesByLesson.get(lesson.id) ?? [];
			let quizWithQuestion: any = null;
			if (lessonQuizzes.length > 0) {
				const sortedQuizzes = [...lessonQuizzes].sort((a, b) => a.id - b.id);
				const firstQuiz = sortedQuizzes[0];
				if (firstQuiz?.questions?.length) {
					const sortedQuestions = [...firstQuiz.questions].sort(
						(a, b) => a.id - b.id,
					);
					const firstQuestion = sortedQuestions[0];
					if (firstQuestion) {
						quizWithQuestion = {
							id: firstQuestion.id,
							title: firstQuestion.title,
							sentence: firstQuestion.sentence,
							points: firstQuestion.points,
							photo: firstQuestion.photo,
							visible: firstQuestion.visible,
							available: firstQuestion.available,
							exist: firstQuestion.exist,
							options: (firstQuestion.options || []).map((option) => ({
								id: option.id,
								identifier: option.identifier,
								sentence: option.sentence,
								correct: option.correct,
								exist: option.exist,
							})),
						};
					}
				}
			}

			return {
				id: lesson.id,
				topic: lesson.topic,
				year: lesson.year,
				date: lesson.date,
				type: lesson.type,
				exist: lesson.exist,
				createdAt: lesson.createdAt,
				updatedAt: lesson.updatedAt,
				course: lesson.course,
				area: lesson.area,
				period: lesson.period,
				institute: lesson.institute,
				materials: materialsByLesson.get(lesson.id) ?? [],
				quizQuestion: quizWithQuestion,
				activities: activitiesByLesson.get(lesson.id) ?? [],
			};
		});
	}
}
