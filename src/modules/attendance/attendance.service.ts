import {
	BadRequestException,
	ForbiddenException,
	Inject,
	Injectable,
	NotFoundException,
	forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
	AttendanceScope,
	AttendanceSession,
} from './attendance-session.entity';
import { AttendanceRecord, AttendanceStatus } from './attendance-record.entity';
import {
	QueryAttendanceDto,
	SaveAttendanceSessionDto,
} from './dto/attendance.dto';
import { Course } from '../courses/course.entity';
import { Lesson } from '../lessons/lesson.entity';
import { User } from '../users/user.entity';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { PeriodReportsService } from '../period-reports/period-reports.service';

@Injectable()
export class AttendanceService {
	constructor(
		@InjectRepository(AttendanceSession)
		private readonly sessionRepo: Repository<AttendanceSession>,
		@InjectRepository(AttendanceRecord)
		private readonly recordRepo: Repository<AttendanceRecord>,
		@InjectRepository(Course)
		private readonly courseRepo: Repository<Course>,
		@InjectRepository(Lesson)
		private readonly lessonRepo: Repository<Lesson>,
		@InjectRepository(User)
		private readonly userRepo: Repository<User>,
		@Inject(forwardRef(() => PeriodReportsService))
		private readonly periodReportsService: PeriodReportsService,
	) {}

	async findSessions(
		query: QueryAttendanceDto,
		user: User,
	): Promise<AttendanceSession[]> {
		const where: any = {};
		if (user.institute?.id) {
			where.institute = { id: user.institute.id };
		}
		if (query.courseId) {
			where.course = { id: Number(query.courseId) };
		}
		if (query.year) {
			where.year = Number(query.year);
		}
		if (query.date) {
			where.date = query.date;
		}
		if (query.scope) {
			where.scope = query.scope;
		}
		if (query.lessonId) {
			where.lesson = { id: Number(query.lessonId) };
		}
		if (query.startTime) {
			where.startTime = query.startTime;
		}

		return this.sessionRepo.find({
			where,
			relations: ['course', 'lesson', 'author', 'records', 'records.student'],
			order: { date: 'DESC', createdAt: 'DESC' },
		});
	}

	async findOne(id: number): Promise<AttendanceSession> {
		const session = await this.sessionRepo.findOne({
			where: { id },
			relations: ['course', 'lesson', 'author', 'records', 'records.student'],
		});
		if (!session) {
			throw new NotFoundException('Sesión de asistencia no encontrada');
		}
		return session;
	}

	async saveSession(
		dto: SaveAttendanceSessionDto,
		user: User,
	): Promise<AttendanceSession> {
		const course = await this.courseRepo.findOne({
			where: { id: dto.courseId },
			relations: ['institute'],
		});
		if (!course) {
			throw new NotFoundException('Curso no encontrado');
		}

		let lesson: Lesson | null = null;
		let periodId: number | null = null;
		if (dto.scope === AttendanceScope.LESSON) {
			if (!dto.lessonId) {
				throw new BadRequestException(
					'lessonId es requerido cuando scope es lesson',
				);
			}
			lesson = await this.lessonRepo.findOne({
				where: { id: dto.lessonId },
				relations: ['course', 'period', 'period.institute'],
			});
			if (!lesson) {
				throw new NotFoundException('Lección no encontrada');
			}
			if (lesson.course?.id !== course.id) {
				throw new BadRequestException(
					'La lección no pertenece al curso indicado',
				);
			}
			if (Number(lesson.year) !== Number(dto.year)) {
				throw new BadRequestException(
					'El año de la lección no coincide con el año de la asistencia',
				);
			}
			periodId = lesson.period?.id ?? null;
			if (!periodId) {
				throw new BadRequestException(
					'La lección no tiene un periodo asignado',
				);
			}
			const lessonInstituteId =
				lesson.period?.institute?.id ?? course.institute?.id;
			if (
				!isGlobalAdmin(user) &&
				user?.institute?.id &&
				lessonInstituteId &&
				user.institute.id !== lessonInstituteId
			) {
				throw new ForbiddenException('No autorizado para esta lección');
			}
			// Period no tiene fechas propias: la lección fija el curso/año/periodo
			// y Lesson.date es solo una fecha de referencia informativa.
			if (Number(dto.date.substring(0, 4)) !== Number(dto.year)) {
				throw new BadRequestException(
					'La fecha de la sesión debe pertenecer al año indicado',
				);
			}
			if (dto.startTime && dto.closingTime && dto.startTime >= dto.closingTime) {
				throw new BadRequestException(
					'La hora de inicio debe ser anterior a la hora de finalización',
				);
			}

			// Tras generar el informe oficial se requiere staff o código de autorización.
			const officialLock = await this.periodReportsService.hasGeneratedOfficialReport(
				course.id,
				periodId,
				Number(dto.year),
			);
			if (officialLock) {
				if (dto.authCode) {
					await this.periodReportsService
						.unlock(
							{
								courseId: course.id,
								periodId,
								year: Number(dto.year),
								code: dto.authCode,
							},
							user,
						)
						.catch(() => undefined);
				}
				await this.periodReportsService.assertCanEditReportData(
					{
						instituteId: course.institute?.id ?? user?.institute?.id,
						courseId: course.id,
						periodId,
						year: Number(dto.year),
					},
					user,
				);
			}
		}

		// startTime diferencia varias sesiones de una misma lección en un mismo día.
		// null = única sesión del día (comportamiento anterior).
		const startTime = dto.scope === AttendanceScope.LESSON ? dto.startTime || null : null;

		// Upsert: curso + lección + fecha + hora de inicio (scope=lesson);
		// curso + fecha para scope=general (sin cambios).
		let existing: AttendanceSession | null = null;
		if (dto.scope === AttendanceScope.LESSON && lesson) {
			existing = await this.sessionRepo.findOne({
				where: {
					scope: AttendanceScope.LESSON,
					course: { id: course.id },
					lesson: { id: lesson.id },
					date: dto.date,
					startTime: startTime ?? IsNull(),
				},
				relations: ['records'],
			});
		} else {
			existing = await this.sessionRepo.findOne({
				where: {
					scope: AttendanceScope.GENERAL,
					course: { id: course.id },
					date: dto.date,
					lesson: IsNull(),
				},
				relations: ['records'],
			});
		}

		const studentIds = dto.records.map((r) => r.studentId);
		const students =
			studentIds.length > 0
				? await this.userRepo.find({ where: { id: In(studentIds) } })
				: [];
		const studentMap = new Map(students.map((s) => [s.id, s]));

		let session: AttendanceSession;
		if (existing) {
			existing.closingTime = dto.closingTime ?? existing.closingTime;
			existing.author = user;
			existing.year = dto.year;
			if (dto.scope === AttendanceScope.LESSON) {
				existing.startTime = startTime;
			}
			await this.recordRepo.delete({ session: { id: existing.id } });
			session = await this.sessionRepo.save(existing);
		} else {
			const institute = course.institute || user.institute;
			session = await this.sessionRepo.save(
				this.sessionRepo.create({
					scope: dto.scope,
					date: dto.date,
					closingTime: dto.closingTime ?? null,
					startTime,
					year: dto.year,
					course,
					lesson,
					institute,
					author: user,
				}),
			);
		}

		const recordsToSave: AttendanceRecord[] = [];
		for (const item of dto.records) {
			const student = studentMap.get(item.studentId);
			if (!student) continue;
			recordsToSave.push(
				this.recordRepo.create({
					session,
					student,
					status: item.status,
					eventTime: item.eventTime ?? null,
					scannedByMarker: Boolean(item.scannedByMarker),
					note: item.note ?? null,
				}),
			);
		}

		if (recordsToSave.length > 0) {
			await this.recordRepo.save(recordsToSave);
		}

		const saved = await this.findOne(session.id);
		if (dto.scope === AttendanceScope.LESSON && periodId) {
			// La auditoría no debe impedir guardar la asistencia si la tabla de
			// auditoría del Plan 02 no está disponible en una instalación antigua.
			await this.periodReportsService
				.auditAttendanceSession(user, {
					instituteId: course.institute?.id ?? user?.institute?.id,
					courseId: course.id,
					periodId,
					year: Number(dto.year),
					sessionId: saved.id,
					detail: `${dto.date}${startTime ? ` ${startTime}` : ''} · ${recordsToSave.length} registros`,
				})
				.catch(() => undefined);
		}
		return saved;
	}

	/**
	 * Agregación de asistencia real por clase para informes por periodo.
	 * Solo cuentan sesiones scope='lesson': la asistencia general de jornada
	 * no debe duplicar retardos ni fallas del mismo día.
	 */
	async getPeriodSummary(
		courseId: number,
		periodId: number,
		year: number,
		user: User,
	) {
		const course = await this.courseRepo.findOne({
			where: { id: Number(courseId) },
			relations: ['institute'],
		});
		if (!course) {
			throw new NotFoundException('Curso no encontrado');
		}
		if (
			!isGlobalAdmin(user) &&
			user?.institute?.id !== course.institute?.id
		) {
			throw new ForbiddenException('No autorizado para este curso');
		}

		const sessions = await this.sessionRepo.find({
			where: {
				scope: AttendanceScope.LESSON,
				course: { id: course.id },
				year: Number(year),
			},
			relations: [
				'records',
				'records.student',
				'lesson',
				'lesson.area',
				'lesson.period',
			],
		});

		const byStudent = new Map<
			number,
			{ studentId: number; fallByArea: Record<number, number>; lateCount: number }
		>();
		let hasLessonSessions = false;

		for (const session of sessions) {
			if (session.lesson?.period?.id !== Number(periodId)) continue;
			hasLessonSessions = true;
			const areaId = session.lesson.area?.id;
			for (const record of session.records || []) {
				const studentId = record.student?.id;
				if (!studentId) continue;
				if (!byStudent.has(studentId)) {
					byStudent.set(studentId, {
						studentId,
						fallByArea: {},
						lateCount: 0,
					});
				}
				const row = byStudent.get(studentId)!;
				if (record.status === AttendanceStatus.ABSENT && areaId) {
					row.fallByArea[areaId] = (row.fallByArea[areaId] || 0) + 1;
				}
				if (record.status === AttendanceStatus.LATE) {
					row.lateCount += 1;
				}
			}
		}

		return {
			courseId: course.id,
			periodId: Number(periodId),
			year: Number(year),
			hasLessonSessions,
			students: Array.from(byStudent.values()),
		};
	}

	async getMonthlySheet(
		courseId: number,
		year: number,
		month: number,
		areaId: number | undefined,
		user: User,
	) {
		if (!courseId || !year || !month || month < 1 || month > 12) {
			throw new BadRequestException('courseId, year y month (1-12) son obligatorios');
		}
		const course = await this.courseRepo.findOne({
			where: { id: Number(courseId) },
			relations: ['institute', 'users', 'users.user'],
		});
		if (!course) {
			throw new NotFoundException('Curso no encontrado');
		}
		if (
			!isGlobalAdmin(user) &&
			user?.institute?.id !== course.institute?.id
		) {
			throw new ForbiddenException('No autorizado para este curso');
		}

		const mm = String(month).padStart(2, '0');
		const prefix = `${year}-${mm}-`;
		const daysInMonth = new Date(year, month, 0).getDate();
		const days = Array.from({ length: daysInMonth }, (_, i) => {
			const day = i + 1;
			const dd = String(day).padStart(2, '0');
			const dateStr = `${prefix}${dd}`;
			const weekday = new Date(year, month - 1, day).getDay();
			return {
				day,
				date: dateStr,
				weekday,
				isWeekend: weekday === 0 || weekday === 6,
			};
		});

		const sessions = await this.sessionRepo.find({
			where: {
				course: { id: course.id },
				year: Number(year),
			},
			relations: [
				'records',
				'records.student',
				'lesson',
				'lesson.area',
			],
		});

		const areaMap = new Map<number, { id: number; name: string }>();
		for (const s of sessions) {
			const a = s.lesson?.area;
			if (a?.id && !areaMap.has(a.id)) {
				areaMap.set(a.id, { id: a.id, name: a.name });
			}
		}

		const studentMap = new Map<
			number,
			{
				studentId: number;
				name: string;
				lastName: string;
				fullName: string;
				cells: Record<number, { status: AttendanceStatus; count: number }>;
				totals: { absent: number; late: number; excused: number; present: number };
			}
		>();

		for (const utc of course.users || []) {
			if (utc.year !== Number(year) || utc.rol !== 'student' || !utc.active) continue;
			const st = utc.user;
			if (!st?.id) continue;
			studentMap.set(st.id, {
				studentId: st.id,
				name: st.name || '',
				lastName: st.lastName || '',
				fullName: `${st.lastName || ''} ${st.name || ''}`.trim() || `Estudiante ${st.id}`,
				cells: {},
				totals: { absent: 0, late: 0, excused: 0, present: 0 },
			});
		}

		const priority: Record<AttendanceStatus, number> = {
			[AttendanceStatus.ABSENT]: 5,
			[AttendanceStatus.LATE]: 4,
			[AttendanceStatus.EARLY_EXIT]: 3,
			[AttendanceStatus.EXCUSED]: 2,
			[AttendanceStatus.PRESENT]: 1,
		};

		for (const session of sessions) {
			const dateStr = String(session.date || '').slice(0, 10);
			if (!dateStr.startsWith(prefix)) continue;
			if (areaId && session.lesson?.area?.id !== Number(areaId)) continue;
			const day = Number(dateStr.slice(8, 10));
			if (!day || day < 1 || day > daysInMonth) continue;

			for (const record of session.records || []) {
				const st = record.student;
				if (!st?.id) continue;
				if (!studentMap.has(st.id)) {
					studentMap.set(st.id, {
						studentId: st.id,
						name: st.name || '',
						lastName: st.lastName || '',
						fullName: `${st.lastName || ''} ${st.name || ''}`.trim() || `Estudiante ${st.id}`,
						cells: {},
						totals: { absent: 0, late: 0, excused: 0, present: 0 },
					});
				}
				const row = studentMap.get(st.id)!;
				if (record.status === AttendanceStatus.ABSENT) row.totals.absent += 1;
				else if (record.status === AttendanceStatus.LATE) row.totals.late += 1;
				else if (record.status === AttendanceStatus.EXCUSED) row.totals.excused += 1;
				else if (record.status === AttendanceStatus.PRESENT) row.totals.present += 1;

				const prev = row.cells[day];
				if (!prev || priority[record.status] > priority[prev.status]) {
					row.cells[day] = {
						status: record.status,
						count: (prev?.count || 0) + 1,
					};
				} else {
					prev.count += 1;
				}
			}
		}

		const students = Array.from(studentMap.values()).sort((a, b) =>
			a.fullName.localeCompare(b.fullName, 'es'),
		);

		return {
			courseId: course.id,
			courseName: course.name,
			year: Number(year),
			month: Number(month),
			areaId: areaId ? Number(areaId) : null,
			areas: Array.from(areaMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'es')),
			days,
			students,
		};
	}
}
