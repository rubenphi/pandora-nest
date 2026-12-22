import { PDFDocument } from 'pdf-lib';
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
	Inject,
	forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { jsPDF } from 'jspdf';
import { getUploadsDir } from '../../common/utils/paths.util';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { isSchoolAdmin, Role } from '../auth/roles.decorator';
import { User } from '../users/user.entity';
import { UserGuardian } from '../users/user-guardian.entity';
import { Course } from '../courses/course.entity';
import { Period } from '../periods/period.entity';
import { AcademicConfig, Institute } from '../institutes/institute.entity';
import {
	getPerformanceLevels,
	PERFORMANCE_LEVEL_KEYS,
	resolvePerformanceLevel,
	shortPerformanceLabel,
} from '../institutes/academic-config.util';
import { Area } from '../areas/area.entity';
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';
import { EnrollmentStatus, UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { CourseAreaWeeklyHours } from '../courses/course-area-weekly-hours.entity';
import { GradesService } from '../grades/grades.service';
import { InvitationsService } from '../invitations/invitations.service';
import { InvitationScope } from '../invitations/invitation-scopes';
import { PeriodDeadline } from './entities/period-deadline.entity';
import {
	PeriodReportSheet,
	PeriodReportSheetStatus,
} from './entities/period-report-sheet.entity';
import { PeriodReportSheetStudent } from './entities/period-report-sheet-student.entity';
import {
	PeriodOfficialReport,
	PeriodOfficialReportStatus,
} from './entities/period-official-report.entity';
import { PeriodReportAudit } from './entities/period-report-audit.entity';
import { PeriodReportUnlockGrant } from './entities/period-report-unlock-grant.entity';
import { ReportCodeBank, ReportCodeBankStatus, ReportCodeBankType } from './entities/report-code-bank.entity';
import { SetPeriodDeadlineDto } from './dto/set-period-deadline.dto';
import { SubmitPeriodReportSheetDto } from './dto/submit-period-report-sheet.dto';
import { GeneratePeriodReportsDto } from './dto/generate-period-reports.dto';
import { UnlockPeriodReportsDto } from './dto/unlock-period-reports.dto';
import { UpdateSheetStudentDto } from './dto/update-sheet-student.dto';
import { AnnualReportQueryDto } from './dto/annual-report-query.dto';
import { PeriodSummaryQueryDto } from './dto/period-summary-query.dto';
import { SabanaQueryDto } from './dto/sabana-query.dto';
import { RankingsQueryDto } from './dto/rankings-query.dto';
import { UpdateEnrollmentStatusDto } from './dto/update-enrollment-status.dto';
import {
	asignarPuestos,
	calcularNotaFinalArea,
	calcularPromedioGeneral,
	round2,
} from './annual-report.util';
import { AttendanceService } from '../attendance/attendance.service';
import {
  InstituteBrandingService,
  BrandingResponse,
} from '../institutes/institute-branding.service';
import { documentTypeLabel } from '../../common/vars/document-types';

const STAFF_ROLES = [Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator];

function hexToRgb(hex?: string | null): [number, number, number] | null {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return null;
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const TEXTO_BLANCO: [number, number, number] = [255, 255, 255];
const TEXTO_OSCURO: [number, number, number] = [0, 0, 0];

function luminanciaRgb(rgb: [number, number, number]): number {
  const lineal = rgb.map((canal) => {
    const valor = canal / 255;
    return valor <= 0.03928 ? valor / 12.92 : ((valor + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lineal[0] + 0.7152 * lineal[1] + 0.0722 * lineal[2];
}

function contrasteRgb(a: [number, number, number], b: [number, number, number]): number {
  const la = luminanciaRgb(a);
  const lb = luminanciaRgb(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function aclararRgb(rgb: [number, number, number], factor: number): [number, number, number] {
  return rgb.map((canal) => Math.round(canal + (255 - canal) * factor)) as [number, number, number];
}

// El color institucional manda: se elige el texto con mayor contraste.
function rgbTextoContrasteRgb(fondo: [number, number, number]): [number, number, number] {
  return contrasteRgb(fondo, TEXTO_BLANCO) >= contrasteRgb(fondo, TEXTO_OSCURO)
    ? TEXTO_BLANCO
    : TEXTO_OSCURO;
}

@Injectable()
export class PeriodReportsService {
	constructor(
		@InjectRepository(PeriodDeadline)
		private readonly deadlineRepo: Repository<PeriodDeadline>,
		@InjectRepository(PeriodReportSheet)
		private readonly sheetRepo: Repository<PeriodReportSheet>,
		@InjectRepository(PeriodReportSheetStudent)
		private readonly sheetStudentRepo: Repository<PeriodReportSheetStudent>,
		@InjectRepository(PeriodOfficialReport)
		private readonly reportRepo: Repository<PeriodOfficialReport>,
		@InjectRepository(PeriodReportAudit)
		private readonly auditRepo: Repository<PeriodReportAudit>,
		@InjectRepository(PeriodReportUnlockGrant)
		private readonly unlockRepo: Repository<PeriodReportUnlockGrant>,
		@InjectRepository(Course)
		private readonly courseRepo: Repository<Course>,
		@InjectRepository(Period)
		private readonly periodRepo: Repository<Period>,
		@InjectRepository(Institute)
		private readonly instituteRepo: Repository<Institute>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepo: Repository<UserToCourse>,
		@InjectRepository(UserGuardian)
		private readonly userGuardianRepo: Repository<UserGuardian>,
		@InjectRepository(CourseAreaTeacher)
		private readonly courseAreaTeacherRepo: Repository<CourseAreaTeacher>,
		@InjectRepository(CourseAreaWeeklyHours)
		private readonly courseAreaWeeklyHoursRepo: Repository<CourseAreaWeeklyHours>,
		@InjectRepository(Area)
		private readonly areaRepo: Repository<Area>,
		@InjectRepository(EducationGradeLevel)
		private readonly gradeLevelRepo: Repository<EducationGradeLevel>,
		@InjectRepository(ReportCodeBank)
		private readonly codeBankRepo: Repository<ReportCodeBank>,
		@Inject(forwardRef(() => GradesService))
		private readonly gradesService: GradesService,
		private readonly invitationsService: InvitationsService,
		@Inject(forwardRef(() => AttendanceService))
		private readonly attendanceService: AttendanceService,
		@Inject(forwardRef(() => InstituteBrandingService))
		private readonly brandingService: InstituteBrandingService,
	) {}

	private isStaff(user: User) {
		return STAFF_ROLES.includes(user?.rol as Role);
	}

	private canManageOfficial(user: User) {
		return STAFF_ROLES.includes(user?.rol as Role);
	}

	private normalizeTargetId(instituteId: number, courseId: number, periodId: number, year: number) {
		return `report-lock:${instituteId}:${courseId}:${periodId}:${year}`;
	}

	private sanitizeName(value: string) {
		return String(value || 'item')
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/[^a-zA-Z0-9-_ ]/g, '')
			.trim()
			.replace(/\s+/g, '-')
			.slice(0, 80) || 'item';
	}

	/** Ordena nombre y apellido según la preferencia del instituto (default: apellido primero). */
	private formatPersonName(
		person: { name?: string | null; lastName?: string | null } | null | undefined,
		institute?: { nameOrder?: Institute['nameOrder'] } | null,
	) {
		const name = String(person?.name || '').trim();
		const lastName = String(person?.lastName || '').trim();
		const parts = institute?.nameOrder === 'name-first'
			? [name, lastName]
			: [lastName, name];
		return parts.filter(Boolean).join(' ');
	}

	private async audit(action: string, user: User, data: Partial<PeriodReportAudit>) {
		await this.auditRepo.save(
			this.auditRepo.create({
				action,
				actorId: user?.id ?? null,
				actorRole: (user?.rol as string) ?? null,
				result: 'ok',
				...data,
			}),
		);
	}

	private async getCourse(courseId: number, user: User) {
		const course = await this.courseRepo.findOne({
			where: { id: courseId },
			relations: ['institute', 'sede', 'educationGradeLevel', 'educationGradeLevel.educationLevel'],
		});
		if (!course) throw new NotFoundException('Course not found');
		if (!isGlobalAdmin(user) && user?.institute?.id !== course.institute?.id) {
			throw new ForbiddenException('No autorizado para este curso');
		}
		return course;
	}

	private async getPeriod(periodId: number, user: User) {
		const period = await this.periodRepo.findOne({
			where: { id: periodId },
			relations: ['institute'],
		});
		if (!period) throw new NotFoundException('Period not found');
		if (!isGlobalAdmin(user) && user?.institute?.id !== period.institute?.id) {
			throw new ForbiddenException('No autorizado para este periodo');
		}
		return period;
	}

	async setDeadline(dto: SetPeriodDeadlineDto, user: User) {
		if (!this.canManageOfficial(user)) throw new ForbiddenException('No autorizado');
		const institute = await this.instituteRepo.findOneBy({ id: dto.instituteId });
		if (!institute) throw new NotFoundException('Institute not found');
		const period = await this.getPeriod(dto.periodId, user);
		if (!isGlobalAdmin(user) && user?.institute?.id !== dto.instituteId) {
			throw new ForbiddenException('No autorizado');
		}
		let deadline = await this.deadlineRepo.findOne({
			where: { institute: { id: dto.instituteId }, period: { id: dto.periodId }, year: dto.year },
			relations: ['institute', 'period'],
		});
		if (!deadline) {
			deadline = this.deadlineRepo.create({
				institute,
				period,
				year: dto.year,
				createdBy: user,
			});
		}
		deadline.deadlineAt = new Date(dto.deadlineAt);
		deadline.updatedBy = user;
		const saved = await this.deadlineRepo.save(deadline);
		await this.audit('DEADLINE_SET', user, {
			instituteId: dto.instituteId,
			periodId: dto.periodId,
			year: dto.year,
			targetId: `deadline:${saved.id}`,
			detail: saved.deadlineAt.toISOString(),
		});
		return saved;
	}

	async getDeadlines(instituteId: number, year: number, user: User) {
		const effectiveInstituteId = isGlobalAdmin(user) ? instituteId : user?.institute?.id;
		if (!effectiveInstituteId) return [];
		return this.deadlineRepo.find({
			where: { institute: { id: effectiveInstituteId }, ...(year ? { year } : {}) },
			relations: ['period', 'institute'],
			order: { year: 'DESC', deadlineAt: 'ASC' },
		});
	}

	async getCurrentDeadline(courseId: number, periodId: number, year: number, user: User) {
		const course = await this.getCourse(courseId, user);
		return this.deadlineRepo.findOne({
			where: { institute: { id: course.institute.id }, period: { id: periodId }, year },
			relations: ['period'],
		});
	}

	private async getActiveUnlock(user: User, instituteId: number, courseId: number, periodId: number, year: number) {
		const targetId = this.normalizeTargetId(instituteId, courseId, periodId, year);
		const grant = await this.unlockRepo.findOne({
			where: { user: { id: user.id }, instituteId, courseId, periodId, year, targetId, active: true },
			order: { createdAt: 'DESC' },
		});
		if (!grant) return null;
		if (new Date(grant.expiresAt).getTime() <= Date.now()) {
			grant.active = false;
			await this.unlockRepo.save(grant);
			return null;
		}
		return grant;
	}

	async unlock(dto: UnlockPeriodReportsDto, user: User) {
		const course = await this.getCourse(dto.courseId, user);
		await this.getPeriod(dto.periodId, user);
		const targetId = this.normalizeTargetId(course.institute.id, dto.courseId, dto.periodId, dto.year);
		await this.invitationsService.consumeOrFail(
			{
				code: dto.code,
				scope: InvitationScope.GradesReportUnlock,
				instituteId: course.institute.id,
				targetId,
			} as any,
			user,
		);
		const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
		const grant = await this.unlockRepo.save(
			this.unlockRepo.create({
				user,
				instituteId: course.institute.id,
				courseId: dto.courseId,
				periodId: dto.periodId,
				year: dto.year,
				targetId,
				expiresAt,
				active: true,
			}),
		);
		await this.audit('UNLOCK_BY_AUTH', user, {
			instituteId: course.institute.id,
			courseId: dto.courseId,
			periodId: dto.periodId,
			year: dto.year,
			targetId,
			detail: `grant:${grant.id}`,
		});
		return { ok: true, expiresAt, targetId };
	}

	private async getStudentsForCourse(courseId: number, year: number) {
		const enrollments = await this.userToCourseRepo.find({
			where: { course: { id: courseId }, year, active: true, rol: 'student' },
			relations: ['user'],
		});
		return enrollments.map((e) => e.user).filter(Boolean);
	}

	private async getMissingSubjectSnapshots(
		courseId: number,
		periodId: number,
		year: number,
		institute?: { nameOrder?: Institute['nameOrder'] } | null,
	) {
		const enrolledStudents = await this.getStudentsForCourse(courseId, year);
		if (enrolledStudents.length === 0) return [];
		const assignments = await this.courseAreaTeacherRepo.find({
			where: { course: { id: courseId }, year, active: true },
			relations: ['area', 'teacher'],
		});
		const sheets = await this.sheetRepo.find({
			where: { course: { id: courseId }, period: { id: periodId }, year },
			relations: ['area', 'submittedBy'],
		});
		const submittedAreaIds = new Set((sheets || []).map((s) => s.area?.id).filter(Boolean));
		const missing = assignments
			.filter((a) => a.area?.id && a.teacher?.id)
			.filter((a) => !submittedAreaIds.has(a.area.id))
			.map((a) => ({
				areaId: a.area.id,
				areaName: a.area.name,
				teacherId: a.teacher.id,
				teacherName: this.formatPersonName(a.teacher, institute) || a.teacher.email || `Docente ${a.teacher.id}`,
			}));
		const seen = new Set<string>();
		return missing.filter((m) => {
			const k = `${m.areaId}`;
			if (seen.has(k)) return false;
			seen.add(k);
			return true;
		});
	}

	private async getCourseAreas(
		courseId: number,
		year: number,
		institute?: { nameOrder?: Institute['nameOrder'] } | null,
	) {
		const assignments = await this.courseAreaTeacherRepo.find({
			where: { course: { id: courseId }, year, active: true },
			relations: ['area', 'teacher'],
		});
		const seen = new Set<number>();
		return assignments
			.filter((a) => a.area?.id)
			.filter((a) => { if (seen.has(a.area.id)) return false; seen.add(a.area.id); return true; })
			.map((a) => ({ id: a.area.id, name: a.area.name, teacherId: a.teacher?.id ?? null, teacherName: a.teacher ? this.formatPersonName(a.teacher, institute) : null }));
	}

	private async getWeeklyHoursByArea(courseId: number, year: number): Promise<Map<number, number>> {
		const rows = await this.courseAreaWeeklyHoursRepo.find({
			where: { course: { id: courseId }, year },
			relations: ['area'],
		});
		const map = new Map<number, number>();
		for (const row of rows) {
			if (row.area?.id) map.set(row.area.id, Number(row.weeklyHours));
		}
		return map;
	}

	private async computeAverages(courseId: number, periodId: number, year: number, areaId?: number) {
		const averages = await this.gradesService.getStudentAverages(courseId, periodId, year, areaId);
		const map = new Map<number, number>();
		for (const a of averages) map.set(a.studentId, Number(a.average));
		return map;
	}

	async getStatus(courseId: number, periodId: number, year: number, user: User, areaId?: number) {
		const course = await this.getCourse(courseId, user);
		await this.getPeriod(periodId, user);
		const deadline = await this.getCurrentDeadline(courseId, periodId, year, user);
		const sheetWhere: any = { course: { id: courseId }, period: { id: periodId }, year };
		if (areaId) sheetWhere.area = { id: areaId };
		const sheet = await this.sheetRepo.findOne({
			where: sheetWhere,
			relations: ['students', 'students.student', 'submittedBy', 'area'],
			order: { updatedAt: 'DESC' } as any,
		});
		const sheets = await this.sheetRepo.find({
			where: { course: { id: courseId }, period: { id: periodId }, year },
			relations: ['area', 'submittedBy', 'students', 'students.student'],
		});
		let reports = await this.reportRepo.find({
			where: { course: { id: courseId }, period: { id: periodId }, year },
			relations: ['student', 'generatedBy'],
		});
		const hasOfficial = reports.some((r) => r.status === PeriodOfficialReportStatus.Generated);
		const now = Date.now();
		const deadlinePassed = deadline ? new Date(deadline.deadlineAt).getTime() < now : false;
		const enrolledStudentsCount = (await this.getStudentsForCourse(courseId, year)).length;
		const missingSubjectSnapshots = await this.getMissingSubjectSnapshots(courseId, periodId, year, course.institute);
		const pendingOfficialGeneration =
			deadlinePassed && !hasOfficial && missingSubjectSnapshots.length === 0;
		const unlock = await this.getActiveUnlock(user, course.institute.id, courseId, periodId, year);
		const attendanceSummary = await this.attendanceService.getPeriodSummary(
			courseId,
			periodId,
			year,
			user,
		);
		// Compara el snapshot contra la nota final registrada como fuente al enviarlo.
		// El AVG crudo de grades no aplica la jerarquía refuerzo/nivelación, así que
		// no debe usarse para marcar diferencias aquí. La vista /notas hace además
		// su propia comparación en vivo contra la nota final mostrada al docente.
		const discrepancies = (sheet?.students || []).map((s) => {
			const source = s.sourceAverage ?? null;
			const reported = s.reportedAverage ?? null;
			const mismatch = source != null && reported != null
				? Math.abs(Number(reported) - Number(source)) > 0.01
				: false;
			return {
				studentId: s.student.id,
				reportedAverage: reported,
				currentAverage: source,
				mismatch,
				editedByCoordinator: s.editedByCoordinator,
			};
		});

		return {
			courseId,
			periodId,
			year,
			nameOrder: course.institute?.nameOrder ?? 'lastName-first',
			areaId: areaId ?? null,
			deadline: deadline?.deadlineAt ?? null,
			deadlinePassed,
			hasOfficial,
			pendingOfficialGeneration,
			canManageOfficial: this.canManageOfficial(user),
			isStaff: this.isStaff(user),
			enrolledStudentsCount,
			missingSubjectSnapshots,
			unlock: unlock ? { expiresAt: unlock.expiresAt, targetId: unlock.targetId } : null,
			sheet: sheet
				? {
						id: sheet.id,
						areaId: sheet.area?.id ?? null,
						status: sheet.status,
						submittedAt: sheet.submittedAt,
						submittedBy: sheet.submittedBy ? { id: sheet.submittedBy.id, name: sheet.submittedBy.name } : null,
						students: sheet.students.map((s) => ({
							studentId: s.student?.id,
							name: s.student?.name || '',
							lastName: s.student?.lastName || '',
							studentName: this.formatPersonName(s.student, course.institute),
							reportedAverage: s.reportedAverage,
							sourceAverage: s.sourceAverage,
							judgmentCode: s.judgmentCode ?? null,
							judgmentCode2: s.judgmentCode2 ?? null,
							remedialGrade: s.remedialGrade ?? null,
							editedByCoordinator: s.editedByCoordinator,
							coordinatorEditedAt: s.coordinatorEditedAt,
						})),
				  }
				: null,
			sheets: sheets.map((sh) => ({
				id: sh.id,
				areaId: sh.area?.id ?? null,
				areaName: (sh as any).area?.name ?? null,
				status: sh.status,
				submittedAt: sh.submittedAt,
				submittedBy: sh.submittedBy ? { id: sh.submittedBy.id, name: sh.submittedBy.name } : null,
				students: (sh.students || []).map((st) => ({
					studentId: st.student?.id,
					name: st.student?.name || '',
					lastName: st.student?.lastName || '',
					studentName: st.student
						? this.formatPersonName(st.student, course.institute)
						: `Estudiante ${st.student?.id}`,
					reportedAverage: st.reportedAverage,
					judgmentCode: st.judgmentCode ?? null,
					judgmentCode2: st.judgmentCode2 ?? null,
					remedialGrade: st.remedialGrade ?? null,
					editedByCoordinator: st.editedByCoordinator,
				})),
			})),
			reports: reports.map((r) => ({
				id: r.id,
				studentId: r.student?.id,
				name: r.student?.name || '',
				lastName: r.student?.lastName || '',
				studentName: r.student ? this.formatPersonName(r.student, course.institute) : undefined,
				status: r.status,
				generatedAt: r.generatedAt,
				fileName: r.fileName,
			})),
			discrepancies,
			attendance: {
				hasLessonSessions: attendanceSummary.hasLessonSessions,
				students: attendanceSummary.students,
			},
		};
	}

	async submitSheet(dto: SubmitPeriodReportSheetDto, user: User) {
		const course = await this.getCourse(dto.courseId, user);
		await this.getPeriod(dto.periodId, user);
		const area = await this.areaRepo.findOne({ where: { id: dto.areaId } as any });
		if (!area) throw new NotFoundException('Area not found');
		const status = await this.getStatus(dto.courseId, dto.periodId, dto.year, user, dto.areaId);
		const isStaff = this.isStaff(user);
		const hasAuth = !!dto.authCode;
		let desbloqueado = !!status.unlock;
		if (!desbloqueado && hasAuth && (status.hasOfficial || status.deadlinePassed)) {
			await this.unlock(
				{ courseId: dto.courseId, periodId: dto.periodId, year: dto.year, code: dto.authCode },
				user,
			);
			desbloqueado = true;
		}
		if (status.deadlinePassed && !isStaff && !desbloqueado) {
			throw new BadRequestException('La fecha límite ya venció para enviar la planilla de promedios');
		}
		if (status.hasOfficial && !isStaff && !desbloqueado) {
			throw new BadRequestException('El informe oficial ya fue generado. Se requiere autorización para reenviar.');
		}

		let sheet = await this.sheetRepo.findOne({
			where: { course: { id: dto.courseId }, period: { id: dto.periodId }, year: dto.year, area: { id: dto.areaId } as any } as any,
			relations: ['students', 'students.student', 'institute', 'course', 'period', 'area'],
		});
		if (!sheet) {
			sheet = this.sheetRepo.create({
				institute: course.institute,
				course,
				period: { id: dto.periodId } as Period,
				area,
				year: dto.year,
			});
		}
		sheet.area = area;
		sheet.status = status.hasOfficial ? PeriodReportSheetStatus.ReopenedByAuth : PeriodReportSheetStatus.Submitted;
		sheet.submittedAt = new Date();
		sheet.submittedBy = user;
		sheet = await this.sheetRepo.save(sheet);

		const currentAverages = await this.computeAverages(dto.courseId, dto.periodId, dto.year, dto.areaId);
		const students = await this.getStudentsForCourse(dto.courseId, dto.year);
		const existingCodes = new Map<number, number | null>(
			(sheet.students || []).map((s) => [Number(s.student?.id), s.judgmentCode ?? null]),
		);
		const existingCodes2 = new Map<number, number | null>(
			(sheet.students || []).map((s) => [Number(s.student?.id), s.judgmentCode2 ?? null]),
		);
		const existingRemedial = new Map<number, number | null>(
			(sheet.students || []).map((s) => [Number(s.student?.id), s.remedialGrade ?? null]),
		);
		const byId = new Map((dto.students || []).map((s) => [Number(s.studentId), s]));
		await this.sheetStudentRepo.delete({ sheet: { id: sheet.id } as any });
		const rows: PeriodReportSheetStudent[] = [];
		for (const student of students) {
			const incoming = byId.get(student.id);
			const hasIncoming = incoming?.reportedAverage !== undefined;
			// La fuente es la nota final enviada desde /notas (ya con refuerzo/nivelación
			// aplicados). El AVG crudo solo se usa como fallback cuando el docente
			// no envió valor para ese estudiante.
			const sourceAverage = hasIncoming
				? incoming.reportedAverage
				: currentAverages.has(student.id)
					? currentAverages.get(student.id)
					: null;
			const reportedAverage = hasIncoming ? incoming.reportedAverage : sourceAverage;
			const judgmentCode =
				incoming?.judgmentCode !== undefined
					? incoming.judgmentCode
					: (existingCodes.get(student.id) ?? null);
			const judgmentCode2 =
				incoming?.judgmentCode2 !== undefined
					? incoming.judgmentCode2
					: (existingCodes2.get(student.id) ?? null);
			const remedialGrade =
				incoming?.remedialGrade !== undefined
					? incoming.remedialGrade
					: (existingRemedial.get(student.id) ?? null);
			rows.push(
				this.sheetStudentRepo.create({
					sheet,
					student,
					reportedAverage: reportedAverage == null ? null : Number(reportedAverage),
					sourceAverage: sourceAverage == null ? null : Number(sourceAverage),
					judgmentCode: judgmentCode == null ? null : Number(judgmentCode),
					judgmentCode2: judgmentCode2 == null ? null : Number(judgmentCode2),
					remedialGrade: remedialGrade == null ? null : Number(remedialGrade),
				}),
			);
		}
		await this.sheetStudentRepo.save(rows);
		await this.audit('SHEET_SUBMITTED', user, {
			instituteId: course.institute.id,
			courseId: dto.courseId,
			periodId: dto.periodId,
			year: dto.year,
			targetId: `sheet:${sheet.id}`,
			detail: `area:${dto.areaId};students:${rows.length}`,
		});

		// Si el informe oficial ya existe, una corrección autorizada debe regenerar el PDF vigente.
		if (status.hasOfficial) {
			await this.generateReports(
				{
					courseId: dto.courseId,
					periodId: dto.periodId,
					year: dto.year,
					allowMissingSnapshots: true,
					regenerate: true,
					reason: 'SHEET_RESENT',
				} as any,
				user,
			);
		}
		return this.getStatus(dto.courseId, dto.periodId, dto.year, user);
	}

	async updateSheetStudent(sheetId: number, studentId: number, dto: UpdateSheetStudentDto, user: User) {
		if (!this.isStaff(user)) throw new ForbiddenException('Solo coordinación/admin puede editar la planilla');
		const sheet = await this.sheetRepo.findOne({
			where: { id: sheetId },
			relations: ['course', 'course.institute', 'period', 'students', 'students.student'],
		});
		if (!sheet) throw new NotFoundException('Sheet not found');
		if (!isGlobalAdmin(user) && user.institute?.id !== sheet.course.institute.id) throw new ForbiddenException('No autorizado');
		const row = sheet.students.find((s) => s.student?.id === Number(studentId));
		if (!row) throw new NotFoundException('Student not found in sheet');
		if (dto.reportedAverage !== undefined) {
			row.reportedAverage = dto.reportedAverage == null ? null : Number(dto.reportedAverage);
		}
		if (dto.judgmentCode !== undefined) {
			row.judgmentCode = dto.judgmentCode == null ? null : Number(dto.judgmentCode);
		}
		if (dto.judgmentCode2 !== undefined) {
			row.judgmentCode2 = dto.judgmentCode2 == null ? null : Number(dto.judgmentCode2);
		}
		if (dto.remedialGrade !== undefined) {
			row.remedialGrade = dto.remedialGrade == null ? null : Number(dto.remedialGrade);
		}
		row.editedByCoordinator = true;
		row.coordinatorEditedBy = user;
		row.coordinatorEditedAt = new Date();
		await this.sheetStudentRepo.save(row);
		await this.audit('SNAPSHOT_EDITED', user, {
			instituteId: sheet.course.institute.id,
			courseId: sheet.course.id,
			periodId: sheet.period.id,
			year: sheet.year,
			studentId,
			targetId: `sheet:${sheet.id}`,
			detail: JSON.stringify({ reportedAverage: row.reportedAverage, judgmentCode: row.judgmentCode }),
		});
		const official = await this.reportRepo.findOne({
			where: {
				course: { id: sheet.course.id },
				period: { id: sheet.period.id },
				year: sheet.year,
				status: PeriodOfficialReportStatus.Generated,
			},
		});
		if (official) {
			await this.generateReports(
				{
					courseId: sheet.course.id,
					periodId: sheet.period.id,
					year: sheet.year,
					allowMissingSnapshots: true,
					regenerate: true,
					reason: 'SNAPSHOT_EDITED',
				} as any,
				user,
			);
		}
		return row;
	}

	private safeText(v: any) {
		return String(v ?? '').replace(/\s+/g, ' ').trim();
	}
	private dibujarFirma(
		doc: jsPDF,
		rol: 'rector' | 'director',
		x: number,
		lineaY: number,
		branding?: BrandingResponse,
		aplica = true,
	) {
		if (!aplica || !branding) return;
		const firma = branding.config.signatures?.[rol];
		const imagen = rol === 'rector' ? branding.assets.signatureRector : branding.assets.signatureDirector;
		if (imagen) {
			try {
				const formato = imagen.startsWith('data:image/png') ? 'PNG' : 'JPEG';
				doc.addImage(imagen, formato, x - 20, lineaY - 12, 40, 11);
				return;
			} catch {}
		}
		if (firma) {
			doc.setFont('helvetica', 'italic'); doc.setFontSize(7);
			doc.setTextColor(100, 116, 139);
			doc.text(this.safeText(firma), x, lineaY - 2, { align: 'center', maxWidth: 50 });
			doc.setTextColor(0);
			doc.setFont('helvetica', 'normal');
		}
	}

	private dimensionesImagenMarcaDeAgua(
		doc: jsPDF,
		data: string,
		altoPagina: number,
		escala: number,
		rotacion: number,
	) {
		let propiedades: any = null;
		try {
			propiedades = (doc as any).getImageProperties?.(data);
		} catch {}
		const anchoPx = Number(propiedades?.width);
		const altoPx = Number(propiedades?.height);
		const proporcion =
			Number.isFinite(anchoPx) && Number.isFinite(altoPx) && anchoPx > 0 && altoPx > 0
				? anchoPx / altoPx
				: 1;
		const rad = (rotacion * Math.PI) / 180;
		// La escala indica el alto visual que debe ocupar en la página: 1 = todo
		// el alto. Con rotación, el alto visual es la caja rotada de la imagen.
		const factorAltura = Math.abs(Math.sin(rad)) * proporcion + Math.abs(Math.cos(rad)) || 1;
		const altoImagen = (altoPagina * escala) / factorAltura;
		return { anchoImagen: altoImagen * proporcion, altoImagen };
	}

	private posicionImagenMarcaDeAgua(
		anchoImagen: number,
		altoImagen: number,
		rotacion: number,
		anchoPagina: number,
		altoPagina: number,
	) {
		const rad = (rotacion * Math.PI) / 180;
		const c = Math.cos(rad);
		const s = Math.sin(rad);
		const bboxAncho = Math.abs(c) * anchoImagen + Math.abs(s) * altoImagen;
		const bboxAlto = Math.abs(s) * anchoImagen + Math.abs(c) * altoImagen;
		const limitar = (valor: number, min: number, max: number) =>
			max < min ? (min + max) / 2 : Math.max(min, Math.min(max, valor));
		const centroX = limitar(anchoPagina / 2, bboxAncho / 2, anchoPagina - bboxAncho / 2);
		const centroY = limitar(altoPagina / 2, bboxAlto / 2, altoPagina - bboxAlto / 2);
		// jsPDF rota alrededor de la esquina inferior izquierda: compensamos para
		// que el centro visual quede en el centro de la página.
		return {
			x: centroX - (c * anchoImagen - s * altoImagen) / 2,
			y: centroY - altoImagen + (s * anchoImagen + c * altoImagen) / 2,
		};
	}

	private aplicarMarcaDeAgua(doc: jsPDF, branding?: BrandingResponse) {
		const marca = branding?.config?.watermark;
		if (!branding || !marca || marca.mode === 'none') return;
		if (branding.config.applyTo?.officialReports === false) return;

		const opacidad = Math.min(0.2, Math.max(0.05, Number(marca.opacity ?? 0.12)));
		const rotacion = Number(marca.rotation ?? -35);
		const escala = Math.min(1, Math.max(0.5, Number(marca.scale ?? 0.8)));
		const ancho = doc.internal.pageSize.getWidth();
		const alto = doc.internal.pageSize.getHeight();
		const datosImagen = marca.mode === 'image' ? branding.assets.watermark : null;
		const formatoImagen = datosImagen?.startsWith('data:image/png') ? 'PNG' : 'JPEG';
		const dimensiones = datosImagen
			? this.dimensionesImagenMarcaDeAgua(doc, datosImagen, alto, escala, rotacion)
			: null;
		const posicion = dimensiones
			? this.posicionImagenMarcaDeAgua(
					dimensiones.anchoImagen,
					dimensiones.altoImagen,
					rotacion,
					ancho,
					alto,
			  )
			: null;
		const GState = (doc as any).GState;
		const estado = GState ? new GState({ opacity: opacidad }) : null;
		const totalPaginas = doc.getNumberOfPages();

		for (let pagina = 1; pagina <= totalPaginas; pagina++) {
			doc.setPage(pagina);
			if (estado) doc.setGState(estado);
			if (marca.mode === 'text' && marca.text) {
				doc.setFont('helvetica', 'bold');
				doc.setFontSize(Math.max(24, Math.round(52 * escala)));
				doc.setTextColor(130, 130, 130);
				doc.text(this.safeText(marca.text!).toUpperCase(), ancho / 2, alto / 2, {
					align: 'center',
					angle: rotacion,
				});
			} else if (datosImagen && dimensiones && posicion) {
				doc.addImage(
					datosImagen,
					formatoImagen,
					posicion.x,
					posicion.y,
					dimensiones.anchoImagen,
					dimensiones.altoImagen,
					undefined,
					'FAST',
					rotacion,
				);
			}
			if (estado) doc.setGState(new GState({ opacity: 1 }));
		}
		doc.setTextColor(0);
	}

	private async buildPdf(report: {
		instituteName: string;
		courseName: string;
		periodName: string;
		year: number;
		studentName: string;
		studentDocument?: string | null;
		studentDocumentType?: string | null;
		studentCode?: string | null;
		sede?: string | null;
		areas: Array<{ areaId?: number; areaName: string; average: number | null; remedialGrade?: number | null; teacherName?: string | null; weeklyHours?: number | null; fall?: number | null; observation?: string | null; fromSnapshot: boolean; autoCreated?: boolean }>;
		generalAverage: number | null;
		lateCount: number | null;
		generatedAt: Date;
		place?: number | null;
		placeInGrade?: number | null;
		placeInInstitution?: number | null;
		totalStudents?: number | null;
		branding?: BrandingResponse;
		academicConfig?: AcademicConfig | null;
	}) {
		const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait' });
		const pageW = doc.internal.pageSize.getWidth();
		const pageH = doc.internal.pageSize.getHeight();
		const m = 10;
		const contentW = pageW - m * 2;
		const aplicaBranding = report.branding?.config?.applyTo?.officialReports !== false;
		const primaryHex = (aplicaBranding ? report.branding?.config?.primaryColor : null) || '#1E3A8A';
		const primary = hexToRgb(primaryHex) || ([30, 58, 138] as [number, number, number]);
		const textoPrimario = rgbTextoContrasteRgb(primary);
		const secundario =
			(aplicaBranding ? hexToRgb(report.branding?.config?.secondaryColor) : null) || aclararRgb(primary, 0.42);
		const textoSecundario = rgbTextoContrasteRgb(secundario);
		const ondaSuave = aclararRgb(primary, 0.72);
		const linea: [number, number, number] = [226, 232, 240];
		const superficie: [number, number, number] = [248, 250, 252];
		const apagado: [number, number, number] = [100, 116, 139];
		const fecha = report.generatedAt.toISOString().slice(0, 10);
		const marcasPagina: Array<{ pagina: number; x: number; y: number; w: number; prefijo: string }> = [];
		let y = m;

		// Los colores y umbrales son los configurados en /admin/evaluacion.
		const nivelesDesempeno = getPerformanceLevels(report.academicConfig, report.year);
		const parDesempeno = (color?: string | null) => {
			const fondo = hexToRgb(color) || hexToRgb(nivelesDesempeno.alto.color) || ([16, 185, 129] as [number, number, number]);
			return { fondo, texto: rgbTextoContrasteRgb(fondo) };
		};

		const dibujarOndasSuperiores = (compacta = false) => {
			const alto = compacta ? 13 : 34;
			// La curva se levanta antes del bloque del logo, que queda sobre papel limpio.
			doc.setFillColor(...ondaSuave);
			doc.path([
				{ op: 'm', c: [pageW * 0.2, 0] },
				{ op: 'l', c: [pageW, 0] },
				{ op: 'l', c: [pageW, alto * 0.72] },
				{ op: 'c', c: [pageW * 0.8, alto * 0.72, pageW * 0.62, alto * 0.55, pageW * 0.46, alto * 0.3] },
				{ op: 'c', c: [pageW * 0.34, alto * 0.12, pageW * 0.26, alto * 0.04, pageW * 0.2, 0] },
				{ op: 'h', c: [] },
			]).fill();
			doc.setFillColor(...primary);
			doc.path([
				{ op: 'm', c: [pageW * 0.26, 0] },
				{ op: 'l', c: [pageW, 0] },
				{ op: 'l', c: [pageW, alto * 0.45] },
				{ op: 'c', c: [pageW * 0.82, alto * 0.45, pageW * 0.66, alto * 0.32, pageW * 0.52, alto * 0.16] },
				{ op: 'c', c: [pageW * 0.4, alto * 0.03, pageW * 0.3, 0, pageW * 0.26, 0] },
				{ op: 'h', c: [] },
			]).fill();
		};

		const dibujarOndasInferiores = () => {
			doc.setFillColor(...ondaSuave);
			doc.path([
				{ op: 'm', c: [0, pageH] },
				{ op: 'l', c: [pageW, pageH] },
				{ op: 'l', c: [pageW, pageH - 9] },
				{ op: 'c', c: [pageW * 0.72, pageH - 9, pageW * 0.56, pageH - 16, pageW * 0.28, pageH - 12] },
				{ op: 'c', c: [pageW * 0.1, pageH - 9, pageW * 0.04, pageH - 8, 0, pageH - 10] },
				{ op: 'h', c: [] },
			]).fill();
			doc.setFillColor(...primary);
			doc.path([
				{ op: 'm', c: [0, pageH] },
				{ op: 'l', c: [pageW, pageH] },
				{ op: 'l', c: [pageW, pageH - 4] },
				{ op: 'c', c: [pageW * 0.7, pageH - 4, pageW * 0.54, pageH - 9, pageW * 0.26, pageH - 6] },
				{ op: 'c', c: [pageW * 0.1, pageH - 4, pageW * 0.04, pageH - 4, 0, pageH - 5] },
				{ op: 'h', c: [] },
			]).fill();
		};

		const dibujarBadge = (
			texto: string,
			x: number,
			by: number,
			w: number,
			color: [number, number, number],
			colorTexto: [number, number, number],
			altura = 7,
			tamano = 7,
		) => {
			doc.setFillColor(...color);
			doc.roundedRect(x, by, w, altura, altura / 2, altura / 2, 'F');
			doc.setTextColor(...colorTexto);
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(tamano);
			doc.text(this.safeText(texto), x + w / 2, by + altura / 2 + tamano * 0.12, {
				align: 'center',
				maxWidth: w - 3,
			});
		};

		dibujarOndasSuperiores();
		const logo = aplicaBranding ? report.branding?.assets.logo : null;
		let textoX = m + 2;
		if (logo) {
			try {
				doc.addImage(logo, logo.startsWith('data:image/png') ? 'PNG' : 'JPEG', m + 1.5, 6.5, 17, 15);
				textoX = m + 24;
			} catch {}
		}
		doc.setTextColor(15, 23, 42);
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(11.5);
		doc.text(this.safeText(report.instituteName || 'INSTITUCIÓN EDUCATIVA').toUpperCase(), textoX, 10, {
			maxWidth: contentW - 92,
		});
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(8);
		const municipio = aplicaBranding ? report.branding?.config?.municipality : null;
		const subtitulo = [municipio, report.sede].filter(Boolean).join(' · ');
		doc.text(this.safeText(subtitulo), textoX, 15.5, { maxWidth: contentW - 92 });
		const badgeX = pageW - m - 61;
		dibujarBadge('INFORME VALORATIVO', badgeX, 7, 61, secundario, textoSecundario, 8.5, 7.2);
		dibujarBadge(
			`${this.safeText(report.periodName || 'Periodo').toUpperCase()} · ${report.year}`,
			badgeX,
			17,
			61,
			aclararRgb(primary, 0.18),
			textoPrimario,
			7,
			6.5,
		);

		y = 35;
		const metaY = y;
		const leftW = contentW * 0.56;
		const rightX = m + leftW + 5;
		const rightW = contentW - leftW - 5;
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(7.2);
		doc.setTextColor(...apagado);
		doc.text('ESTUDIANTE', m, metaY);
		doc.setTextColor(15, 23, 42);
		doc.setFontSize(11);
		doc.text(this.safeText(report.studentName).toUpperCase(), m, metaY + 6, { maxWidth: leftW - 2 });
		const siglaDocumento = documentTypeLabel(report.studentDocumentType).split(' - ')[0];
		const documento = [siglaDocumento, report.studentDocument].filter(Boolean).join(' ');
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(7.6);
		doc.setTextColor(...apagado);
		doc.text(
			[this.safeText(documento) || 'Documento: -', report.studentCode ? `Cód: ${this.safeText(report.studentCode)}` : '']
				.filter(Boolean)
				.join('   ·   '),
			m,
			metaY + 11,
			{ maxWidth: leftW - 2 },
		);
		dibujarBadge(`Grado: ${this.safeText(report.courseName)}`, m, metaY + 13, 42, superficie, [15, 23, 42], 6.5, 7);
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(7.2);
		doc.setTextColor(...apagado);
		doc.text('DATOS DEL INFORME', rightX, metaY);
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(8);
		doc.setTextColor(15, 23, 42);
		doc.text(`Sede: ${this.safeText(report.sede || '-')}`, rightX, metaY + 6, { maxWidth: rightW });
		doc.text(
			`Periodo: ${this.safeText(report.periodName || '-')}   ·   Año: ${report.year}`,
			rightX,
			metaY + 10.5,
			{ maxWidth: rightW },
		);
		doc.setTextColor(...apagado);
		doc.setFontSize(7);
		marcasPagina.push({ pagina: 1, x: rightX, y: metaY + 15, w: rightW, prefijo: `Emisión: ${fecha} · ` });
		y = metaY + 20;

		const cols = [
			{ label: 'ÁREAS / ASIGNATURAS', w: contentW * 0.56, align: 'left' as const },
			{ label: 'FALL', w: contentW * 0.08, align: 'center' as const },
			{ label: 'IHS', w: contentW * 0.08, align: 'center' as const },
			{ label: 'NOTA', w: contentW * 0.12, align: 'center' as const },
			{ label: 'DESEMPEÑO', w: contentW * 0.16, align: 'center' as const },
		];
		const dibujarCabeceraTabla = () => {
			doc.setFillColor(...primary);
			doc.roundedRect(m, y, contentW, 6.4, 2.2, 2.2, 'F');
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(7.2);
			doc.setTextColor(...textoPrimario);
			let x = m;
			for (const col of cols) {
				const tx = col.align === 'left' ? x + 2.5 : x + col.w / 2;
				doc.text(col.label, tx, y + 4.3, { align: col.align, maxWidth: col.w - 3 });
				x += col.w;
			}
			y += 6.4;
		};
		const dibujarCabeceraCompacta = () => {
			dibujarOndasSuperiores(true);
			doc.setTextColor(15, 23, 42);
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(8);
			doc.text(this.safeText(report.instituteName || 'INSTITUCIÓN EDUCATIVA').toUpperCase(), m + 2, 8, {
				maxWidth: contentW * 0.62,
			});
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(7);
			doc.setTextColor(...textoPrimario);
			doc.text('INFORME VALORATIVO', pageW - m - 55, 8, { align: 'right', maxWidth: 55 });
			marcasPagina.push({ pagina: doc.getNumberOfPages(), x: m + 2, y: 15.5, w: contentW * 0.62, prefijo: '' });
			y = m + 17;
		};
		const ensureSpace = (h: number) => {
			if (y + h > pageH - 78) {
				doc.addPage();
				dibujarCabeceraCompacta();
				dibujarCabeceraTabla();
			}
		};

		dibujarCabeceraTabla();
		for (const [indice, area] of report.areas.entries()) {
			const docente = this.safeText(area.teacherName);
			const obsText = this.safeText(area.observation);
			const hasRemedial = area.remedialGrade != null && Number.isFinite(Number(area.remedialGrade));
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(6.1);
			const obsLines: string[] = obsText ? doc.splitTextToSize(obsText, cols[0].w - 4) : [];
			const headerOffset = docente ? 6.2 : 4.2;
			const baseMinH = hasRemedial ? 8.8 : 6.6;
			const rowH = Math.max(baseMinH, headerOffset + (obsLines.length ? obsLines.length * 2.7 + 1.4 : 0));
			ensureSpace(rowH);
			if (indice % 2 === 1) {
				doc.setFillColor(...superficie);
				doc.rect(m, y, contentW, rowH, 'F');
			}
			doc.setDrawColor(...linea);
			doc.setLineWidth(0.1);
			doc.line(m, y + rowH, m + contentW, y + rowH);
			const avg = area.average;
			const effectiveAvg = hasRemedial ? Number(area.remedialGrade) : avg;
			const perf = resolvePerformanceLevel(effectiveAvg, report.academicConfig, report.year);
			const esBajo = perf?.key === 'bajo';
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(7.8);
			doc.setTextColor(15, 23, 42);
			if (docente) {
				doc.text(this.safeText(area.areaName), m + 2.5, y + 2.8, { maxWidth: cols[0].w - 4 });
				doc.setFont('helvetica', 'normal');
				doc.setFontSize(6.2);
				doc.setTextColor(...apagado);
				doc.text(`Doc.: ${docente}`, m + 2.5, y + 5.5, { maxWidth: cols[0].w - 4 });
			} else {
				doc.text(this.safeText(area.areaName), m + 2.5, y + 4.1, { maxWidth: cols[0].w - 4 });
			}
			if (obsLines.length) {
				doc.setFont('helvetica', 'normal');
				doc.setFontSize(6.1);
				doc.setTextColor(51, 65, 85);
				const obsStartY = y + (docente ? 8.1 : 6.4);
				obsLines.forEach((lineTxt, li) => {
					doc.text(lineTxt, m + 2.5, obsStartY + li * 2.7, { maxWidth: cols[0].w - 4 });
				});
			}
			const values = [
				area.fall == null ? '-' : String(area.fall),
				area.weeklyHours == null ? '-' : String(area.weeklyHours),
				effectiveAvg == null ? '-' : Number(effectiveAvg).toFixed(1),
				perf?.shortLabel || '-',
			];
			const cellTextY = y + Math.min(rowH / 2 + 1, 4.6);
			for (let i = 1; i < cols.length; i++) {
				const cx = m + cols.slice(0, i).reduce((s, cc) => s + cc.w, 0);
				const col = cols[i];
				const centro = cx + col.w / 2;
				if (i === 3 && hasRemedial) {
					const remY = y + 3.6;
					const subY = y + 6.9;
					if (esBajo && perf) {
						const { fondo, texto } = parDesempeno(perf.color);
						doc.setFillColor(...fondo);
						doc.roundedRect(cx + 0.8, y + 0.8, col.w - 1.6, 4.2, 1.4, 1.4, 'F');
						doc.setTextColor(...texto);
					} else {
						doc.setTextColor(15, 23, 42);
					}
					doc.setFont('helvetica', 'bold');
					doc.setFontSize(7.6);
					doc.text(values[i - 1], centro, remY, { align: 'center', maxWidth: col.w - 2 });
					doc.setFont('helvetica', 'normal');
					doc.setFontSize(5.2);
					doc.setTextColor(...apagado);
					doc.text('Nivelación', centro, subY, { align: 'center', maxWidth: col.w - 1.2 });
					continue;
				}
				if (i === 3 && esBajo && perf) {
					const { fondo, texto } = parDesempeno(perf.color);
					doc.setFillColor(...fondo);
					doc.roundedRect(cx + 0.8, y + 1, col.w - 1.6, Math.min(rowH - 2, 5.2), 1.6, 1.6, 'F');
					doc.setTextColor(...texto);
					doc.setFont('helvetica', 'bold');
					doc.setFontSize(7.8);
					doc.text(values[i - 1], centro, cellTextY, { align: 'center', maxWidth: col.w - 2 });
					continue;
				}
				if (i === 4 && perf) {
					const { fondo, texto } = parDesempeno(perf.color);
					dibujarBadge(perf.shortLabel, cx + 1.2, y + 1.2, col.w - 2.4, fondo, texto, Math.min(rowH - 2.4, 4.6), 6.3);
					continue;
				}
				doc.setTextColor(15, 23, 42);
				doc.setFont('helvetica', i === 3 ? 'bold' : 'normal');
				doc.setFontSize(7.6);
				doc.text(values[i - 1], centro, cellTextY, { align: 'center', maxWidth: col.w - 2 });
			}
			y += rowH;
		}

		ensureSpace(54);
		const metricaY = y + 2.5;
		doc.setFillColor(...superficie);
		doc.roundedRect(m, metricaY, contentW, 16, 2.5, 2.5, 'F');
		const valorPromedio = report.generalAverage == null ? '-' : Number(report.generalAverage).toFixed(2);
		const valorPuestoCurso = report.place ? `${report.place}°` : '-';
		const valorPuestoGrado = report.placeInGrade ? `${report.placeInGrade}°` : '-';
		const valorPuestoInst = report.placeInInstitution ? `${report.placeInInstitution}°` : '-';
		const valorTardanzas = report.lateCount == null ? '-' : String(report.lateCount);
		const metricas = [
			{ etiqueta: 'PROMEDIO GENERAL', valor: valorPromedio },
			{ etiqueta: 'PUESTO CURSO', valor: valorPuestoCurso },
			{ etiqueta: 'PUESTO GRADO', valor: valorPuestoGrado },
			{ etiqueta: 'PUESTO INSTITUCIÓN', valor: valorPuestoInst },
			{ etiqueta: 'LLEGADAS TARDE', valor: valorTardanzas },
		];
		const metricaW = contentW / metricas.length;
		metricas.forEach((metrica, i) => {
			const cx = m + metricaW * (i + 0.5);
			if (i > 0) {
				doc.setDrawColor(...linea);
				doc.setLineWidth(0.15);
				doc.line(m + metricaW * i, metricaY + 3, m + metricaW * i, metricaY + 13);
			}
			doc.setTextColor(...apagado);
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(6.6);
			doc.text(metrica.etiqueta, cx, metricaY + 5, { align: 'center', maxWidth: metricaW - 4 });
			doc.setTextColor(...primary);
			doc.setFontSize(12);
			doc.text(metrica.valor, cx, metricaY + 12, { align: 'center', maxWidth: metricaW - 4 });
		});
		y = metricaY + 16;
		if (report.lateCount == null) {
			doc.setFont('helvetica', 'italic');
			doc.setFontSize(6.5);
			doc.setTextColor(...apagado);
			doc.text('Sin sesiones de clase registradas en el periodo para este curso.', m, y + 3.5);
			y += 5;
		}

		doc.setFont('helvetica', 'bold');
		doc.setFontSize(8);
		doc.setTextColor(...apagado);
		doc.text('OBSERVACIONES', m, y + 3);
		y += 4.5;
		doc.setDrawColor(203, 213, 225);
		doc.setLineWidth(0.2);
		doc.roundedRect(m, y, contentW, 12, 2.5, 2.5, 'S');
		y += 14;

		doc.setFillColor(...superficie);
		doc.roundedRect(m, y, contentW, 6.5, 3.2, 3.2, 'F');
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(5.8);
		doc.setTextColor(...apagado);
		doc.text('ESCALA MEN', m + 3, y + 4.2);
		const escalaX = m + 24;
		const escalaGap = 1.4;
		const escalaAncho = (m + contentW - 3 - escalaX - escalaGap * 3) / 4;
		PERFORMANCE_LEVEL_KEYS.forEach((key, indice) => {
			const nivel = nivelesDesempeno[key];
			const { fondo, texto } = parDesempeno(nivel.color);
			const rango = `${Number(nivel.min).toFixed(1)}-${Number(nivel.max).toFixed(1)}`;
			dibujarBadge(
				`${shortPerformanceLabel(nivel, key)} ${rango}`,
				escalaX + indice * (escalaAncho + escalaGap),
				y + 1.4,
				escalaAncho,
				fondo,
				texto,
				3.8,
				5,
			);
		});

		const lineaFirmaY = pageH - 32;
		const anchoFirma = contentW * 0.36;
		const firmaIzqX = m + anchoFirma / 2;
		const firmaDerX = pageW - m - anchoFirma / 2;
		doc.setDrawColor(148, 163, 184);
		doc.setLineWidth(0.2);
		doc.line(m, lineaFirmaY, m + anchoFirma, lineaFirmaY);
		doc.line(pageW - m - anchoFirma, lineaFirmaY, pageW - m, lineaFirmaY);
		this.dibujarFirma(doc, 'rector', firmaIzqX, lineaFirmaY, report.branding, aplicaBranding);
		this.dibujarFirma(doc, 'director', firmaDerX, lineaFirmaY, report.branding, aplicaBranding);
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(7.2);
		doc.setTextColor(15, 23, 42);
		doc.text('Firma Rectoría', firmaIzqX, lineaFirmaY + 4.6, { align: 'center' });
		doc.text('Director de Grado', firmaDerX, lineaFirmaY + 4.6, { align: 'center' });

		const pieTexto = [
			aplicaBranding ? report.branding?.config?.website : null,
			aplicaBranding && report.branding?.config?.accessKey
				? `Clave: ${report.branding.config.accessKey}`
				: null,
		]
			.filter(Boolean)
			.join(' · ');
		const totalPaginas = doc.getNumberOfPages();
		for (let pagina = 1; pagina <= totalPaginas; pagina++) {
			doc.setPage(pagina);
			dibujarOndasInferiores();
			if (pieTexto) {
				doc.setTextColor(...textoPrimario);
				doc.setFont('helvetica', 'normal');
				doc.setFontSize(7);
				doc.text(this.safeText(pieTexto), pageW / 2, pageH - 4.2, { align: 'center', maxWidth: contentW });
			}
		}
		for (const marca of marcasPagina) {
			doc.setPage(marca.pagina);
			doc.setTextColor(...apagado);
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(7);
			doc.text(`${marca.prefijo}Página: ${marca.pagina} de ${totalPaginas}`, marca.x, marca.y, { maxWidth: marca.w });
		}

		this.aplicarMarcaDeAgua(doc, report.branding);
		return Buffer.from(doc.output('arraybuffer'));
	}

	private getReportFilePath(course: Course, period: Period, year: number, student: User) {
		const yearDir = String(year);
		const courseDir = `${this.sanitizeName(course.name)}-${course.id}`;
		const periodDir = `${this.sanitizeName(period.name)}-${period.id}`;
		const fileName = `${this.sanitizeName(student.name || 'estudiante')}-${student.id}.pdf`;
		const relDir = join('informes', yearDir, courseDir, periodDir);
		return { relDir, fileName, relPath: join(relDir, fileName) };
	}

	async generateReports(dto: GeneratePeriodReportsDto, user: User, internal = false) {
		const course = await this.getCourse(dto.courseId, user);
		const period = await this.getPeriod(dto.periodId, user);
		if (!internal && !this.canManageOfficial(user)) throw new ForbiddenException('No autorizado para generar informes oficiales');

		const areas = await this.getCourseAreas(dto.courseId, dto.year, course.institute);
		const weeklyHoursByArea = await this.getWeeklyHoursByArea(dto.courseId, dto.year);
		const sheets = await this.sheetRepo.find({
			where: { course: { id: dto.courseId }, period: { id: dto.periodId }, year: dto.year },
			relations: ['area', 'students', 'students.student'],
		});
		const sheetByArea = new Map<number, PeriodReportSheet>();
		for (const s of sheets) if (s.area?.id) sheetByArea.set(s.area.id, s);
		const missingSubjectSnapshots = areas
			.filter((a) => !sheetByArea.has(a.id))
			.map((a) => ({ areaId: a.id, areaName: a.name, teacherId: a.teacherId, teacherName: a.teacherName }));

		if (!internal && missingSubjectSnapshots.length > 0 && !dto.allowMissingSnapshots) {
			throw new BadRequestException({
				message: 'Faltan planillas de asignaturas para generar el informe oficial',
				code: 'MISSING_SUBJECT_SNAPSHOTS',
				missingSubjectSnapshots,
			});
		}

		const allStudents = await this.getStudentsForCourse(dto.courseId, dto.year);
		const students = dto.studentId ? allStudents.filter((s) => s.id === dto.studentId) : allStudents;
		if (students.length === 0) return { generated: 0, reports: [], missingSubjectSnapshots, autoCreatedSubjectSnapshots: [] };

		const autoCreatedSubjectSnapshots: any[] = [];
		// Si el coordinador/admin/director confirma, crear snapshots faltantes desde notas existentes
		// y si dto.regenerate es true, actualizar filas no editadas manualmente por coordinación.
		for (const area of areas) {
			const existingSheet = sheetByArea.get(area.id);
			if (existingSheet) {
				if (dto.regenerate) {
					const current = await this.computeAverages(dto.courseId, dto.periodId, dto.year, area.id);
					const toUpdate: PeriodReportSheetStudent[] = [];
					for (const row of existingSheet.students || []) {
						if (row.editedByCoordinator) continue;
						const sid = row.student?.id;
						if (!sid) continue;
						const nextVal = current.has(sid) && current.get(sid) != null ? Number(current.get(sid)) : null;
						if (row.reportedAverage !== nextVal || row.sourceAverage !== nextVal) {
							row.reportedAverage = nextVal;
							row.sourceAverage = nextVal;
							toUpdate.push(row);
						}
					}
					if (toUpdate.length) await this.sheetStudentRepo.save(toUpdate);
				}
				continue;
			}
			const current = await this.computeAverages(dto.courseId, dto.periodId, dto.year, area.id);
			let sheet = this.sheetRepo.create({
				institute: course.institute,
				course,
				period: { id: period.id } as Period,
				area: { id: area.id } as any,
				year: dto.year,
				status: PeriodReportSheetStatus.Submitted,
				submittedAt: new Date(),
				submittedBy: user,
				lockReason: null,
				lockedAt: null,
			});
			sheet = await this.sheetRepo.save(sheet);
			const rows: PeriodReportSheetStudent[] = allStudents.map((st) =>
				this.sheetStudentRepo.create({
					sheet,
					student: st,
					reportedAverage: current.has(st.id) && current.get(st.id) != null ? Number(current.get(st.id)) : null,
					sourceAverage: current.has(st.id) && current.get(st.id) != null ? Number(current.get(st.id)) : null,
				}),
			);
			if (rows.length) await this.sheetStudentRepo.save(rows);
			sheet.students = rows;
			(sheet as any).area = { id: area.id, name: area.name };
			sheetByArea.set(area.id, sheet);
			sheets.push(sheet);
			autoCreatedSubjectSnapshots.push({ areaId: area.id, areaName: area.name });
			await this.audit('SHEET_AUTO_CREATED_BY_OFFICIAL_GENERATION', user, {
				instituteId: course.institute?.id,
				courseId: dto.courseId,
				periodId: dto.periodId,
				year: dto.year,
				targetId: `sheet:${sheet.id}`,
				detail: `area:${area.id};students:${rows.length}`,
			});
		}

		// Averages by area: use snapshot reportedAverage (now all areas should have sheet)
		const areaAverages = new Map<number, Map<number, number | null>>();
		for (const area of areas) {
			const map = new Map<number, number | null>();
			const sheet = sheetByArea.get(area.id);
			const current = await this.computeAverages(dto.courseId, dto.periodId, dto.year, area.id);
			for (const st of allStudents) {
				const row = sheet?.students?.find((r) => r.student?.id === st.id);
				const reported = row?.reportedAverage;
				const val = reported != null ? Number(reported) : (current.has(st.id) ? current.get(st.id) : null);
				map.set(st.id, val == null || !Number.isFinite(Number(val)) ? null : Number(val));
			}
			areaAverages.set(area.id, map);
		}

		const generalAverageByStudent = new Map<number, number | null>();
		for (const st of allStudents) {
			const vals = areas
				.map((a) => areaAverages.get(a.id)?.get(st.id) ?? null)
				.filter((v): v is number => v != null && Number.isFinite(Number(v)));
			generalAverageByStudent.set(
				st.id,
				vals.length ? vals.reduce((sum, v) => sum + Number(v), 0) / vals.length : null,
			);
		}
		const placeByStudent = asignarPuestos(
			allStudents.map((st) => ({
				studentId: st.id,
				promedio: generalAverageByStudent.get(st.id) ?? null,
			})),
		);

		// Puestos por grado e institución: solo si todos los cursos del alcance tienen snapshots completos.
		const allInstituteCourses = await this.courseRepo.find({
			where: { institute: { id: course.institute?.id }, exist: true },
			relations: ['educationGradeLevel'],
			order: { name: 'ASC' },
		});
		const missingSnapshotByCourse = new Map<number, boolean>();
		for (const c of allInstituteCourses) {
			const missing = await this.getMissingSubjectSnapshots(c.id, dto.periodId, dto.year, course.institute);
			missingSnapshotByCourse.set(c.id, missing.length > 0);
		}
		const institutionRankAvailable = ![...missingSnapshotByCourse.values()].some(Boolean);
		const gradeLevelId = course.educationGradeLevel?.id ?? null;
		const coursesInGrade = gradeLevelId
			? allInstituteCourses.filter((c) => c.educationGradeLevel?.id === gradeLevelId)
			: [course];
		const gradeRankAvailable = !coursesInGrade.some((c) => missingSnapshotByCourse.get(c.id));

		const computePeriodRankeables = async (courseList: any[]) => {
			const rankeables: Array<{ studentId: number; promedio: number }> = [];
			for (const c of courseList) {
				if (c.id === dto.courseId) {
					for (const st of allStudents) {
						const p = generalAverageByStudent.get(st.id);
						if (p != null) rankeables.push({ studentId: st.id, promedio: Number(p) });
					}
					continue;
				}
				const cAreas = await this.getCourseAreas(c.id, dto.year, course.institute);
				const cEnrollments = await this.userToCourseRepo.find({
					where: { course: { id: c.id }, year: dto.year, rol: 'student' },
					relations: ['user'],
				});
				const cSheets = await this.sheetRepo.find({
					where: { course: { id: c.id }, period: { id: dto.periodId }, year: dto.year },
					relations: ['area', 'students', 'students.student'],
				});
				const snap = new Map<string, number | null>();
				for (const sh of cSheets) {
					if (!sh.area) continue;
					for (const row of sh.students || []) {
						const value = row.reportedAverage ?? row.sourceAverage;
						snap.set(`${sh.area.id}:${row.student?.id}`, value == null || !Number.isFinite(Number(value)) ? null : Number(value));
					}
				}
				for (const enr of cEnrollments) {
					if (enr.enrollmentStatus === EnrollmentStatus.RETIRADO) continue;
					if (!enr.active && enr.enrollmentStatus !== EnrollmentStatus.DESERTOR) continue;
					const st = enr.user;
					if (!st) continue;
					const areaResults = cAreas.map((area) => ({
						areaId: area.id,
						finalGrade: (() => {
							const g = snap.get(`${area.id}:${st.id}`);
							return g == null || !Number.isFinite(Number(g)) ? null : round2(Number(g));
						})(),
						missingPeriodIds: snap.get(`${area.id}:${st.id}`) == null ? [dto.periodId] : [],
					}));
					const { promedio } = calcularPromedioGeneral(areaResults);
					if (promedio != null) rankeables.push({ studentId: st.id, promedio });
				}
			}
			return rankeables;
		};

		const placeInGradeByStudent = gradeRankAvailable
			? asignarPuestos(await computePeriodRankeables(coursesInGrade))
			: new Map<number, number>();
		const placeInInstitutionByStudent = institutionRankAvailable
			? asignarPuestos(await computePeriodRankeables(allInstituteCourses))
			: new Map<number, number>();

		// La asistencia real por clase es la fuente base de Fall y LLEGADAS TARDE.
		// Si no hay sesiones de clase se dejan los campos vacíos: no se inventan datos.
		const attendanceSummary = await this.attendanceService.getPeriodSummary(
			dto.courseId,
			dto.periodId,
			dto.year,
			user,
		);
		const attendanceByStudent = new Map(
			attendanceSummary.students.map((s) => [s.studentId, s]),
		);

		const baseDir = getUploadsDir();
		const branding = await this.brandingService.resolveForRendering(course.institute?.id);

		// Resolver observaciones registradas en las planillas (códigos 1-20 personales, 21-220 área, 221-420 generales)
		const legacyCodeMap: Record<number, number> = { 91: 1, 92: 2, 93: 3, 94: 4, 95: 5, 96: 6, 97: 7, 98: 8 };
		const defaultPersonalMap = new Map<number, string>(
			this.defaultPersonalCodes().map((c) => [c.code, c.label]),
		);
		const generalCodeMap = new Map<number, string>();
		const areaCodeMaps = new Map<number, Map<number, string>>();
		if (course.institute?.id && course.educationGradeLevel?.id) {
			const banks = await this.codeBankRepo.find({
				where: {
					institute: { id: course.institute.id },
					year: dto.year,
					educationGradeLevel: { id: course.educationGradeLevel.id },
				},
				relations: ['area'],
			});
			for (const bank of banks) {
				const target = bank.type === 'GENERAL'
					? generalCodeMap
					: (bank.area?.id ? (areaCodeMaps.get(bank.area.id) || new Map<number, string>()) : null);
				if (!target) continue;
				for (const item of bank.codes || []) {
					const n = Number(item?.code);
					const lbl = String(item?.label || '').trim();
					if (Number.isFinite(n) && lbl) target.set(Math.trunc(n), lbl);
				}
				if (bank.type === 'AREA' && bank.area?.id) areaCodeMaps.set(bank.area.id, target);
			}
		}
		const sheetPersonalMaps = new Map<number, Map<number, string>>();
		const sheetStudentCodes = new Map<string, { c1: number | null; c2: number | null }>();
		const sheetStudentRemedials = new Map<string, number | null>();
		for (const sh of sheets) {
			const aId = sh.area?.id;
			if (!aId) continue;
			const pMap = new Map<number, string>(defaultPersonalMap);
			for (const item of sh.personalCodes || []) {
				const n = Number(item?.code);
				const lbl = String(item?.label || '').trim();
				if (Number.isFinite(n) && n >= 1 && n <= 20 && lbl) pMap.set(Math.trunc(n), lbl);
			}
			sheetPersonalMaps.set(aId, pMap);
			for (const st of sh.students || []) {
				if (!st.student?.id) continue;
				sheetStudentCodes.set(`${aId}:${st.student.id}`, {
					c1: st.judgmentCode ?? null,
					c2: st.judgmentCode2 ?? null,
				});
				sheetStudentRemedials.set(
					`${aId}:${st.student.id}`,
					st.remedialGrade == null || !Number.isFinite(Number(st.remedialGrade))
						? null
						: Number(st.remedialGrade),
				);
			}
		}
		const normalizeObsSentence = (txt: string) => {
			let s = String(txt || '').trim();
			if (!s) return '';
			s = s.charAt(0).toUpperCase() + s.slice(1);
			if (!/[.!?]$/.test(s)) s += '.';
			return s;
		};
		const defaultCodeForAvg = (avg: number | null): number | null => {
			if (avg == null || !Number.isFinite(Number(avg))) return null;
			const perf = resolvePerformanceLevel(Number(avg), course.institute?.academicConfig, dto.year);
			const keyToCode: Record<string, number> = { superior: 1, alto: 2, basico: 3, bajo: 5 };
			return perf?.key ? (keyToCode[perf.key] ?? null) : null;
		};
		const resolveAreaObservation = (areaId: number, studentId: number, avg: number | null): string | null => {
			const pair = sheetStudentCodes.get(`${areaId}:${studentId}`);
			const c1 = pair?.c1 ?? defaultCodeForAvg(avg);
			const c2 = pair?.c2 ?? null;
			const lookup = (raw: number | null): string => {
				if (raw == null) return '';
				const n0 = Number(raw);
				if (!Number.isFinite(n0)) return '';
				const n = legacyCodeMap[n0] ?? Math.trunc(n0);
				if (n >= 1 && n <= 20) return sheetPersonalMaps.get(areaId)?.get(n) || defaultPersonalMap.get(n) || '';
				if (n >= 21 && n <= 220) return areaCodeMaps.get(areaId)?.get(n) || '';
				if (n >= 221 && n <= 420) return generalCodeMap.get(n) || '';
				return '';
			};
			const parts = [lookup(c1), lookup(c2)].map(normalizeObsSentence).filter(Boolean);
			return parts.length ? parts.join(' ') : null;
		};

		const generated: any[] = [];
		for (const student of students) {
			const studentAttendance = attendanceByStudent.get(student.id);
			const areaRows = areas.map((area) => {
				const avg = areaAverages.get(area.id)?.get(student.id) ?? null;
				const remedialGrade = sheetStudentRemedials.get(`${area.id}:${student.id}`) ?? null;
				return {
					areaId: area.id,
					areaName: area.name,
					average: avg,
					remedialGrade,
					teacherName: area.teacherName,
					weeklyHours: weeklyHoursByArea.get(area.id) ?? null,
					fall: attendanceSummary.hasLessonSessions
						? (studentAttendance?.fallByArea[area.id] ?? 0)
						: null,
					observation: resolveAreaObservation(area.id, student.id, avg),
					fromSnapshot: sheetByArea.has(area.id),
					autoCreated: autoCreatedSubjectSnapshots.some((a) => a.areaId === area.id),
				};
			});
			const generalAverage = generalAverageByStudent.get(student.id) ?? null;

			const periodEntity = period;
			const { relDir, fileName, relPath } = this.getReportFilePath(course, periodEntity, dto.year, student);
			const absDir = join(baseDir, relDir);
			if (!existsSync(absDir)) mkdirSync(absDir, { recursive: true });
			const absPath = join(baseDir, relPath);
			const pdf = await this.buildPdf({
				instituteName: course.institute?.name || 'Institución',
				courseName: course.name,
				periodName: period.name,
				year: dto.year,
				studentName: this.formatPersonName(student, course.institute) || `Estudiante ${student.id}`,
				studentDocument: (student as any).document || (student as any).documento || null,
				studentDocumentType: (student as any).documentType || null,
				studentCode: (student as any).code || null,
				sede: course.sede?.name || branding?.config?.municipality || null,
				areas: areaRows,
				generalAverage,
				lateCount: attendanceSummary.hasLessonSessions
					? (studentAttendance?.lateCount ?? 0)
					: null,
				generatedAt: new Date(),
				place: placeByStudent.get(student.id) ?? null,
				placeInGrade: placeInGradeByStudent.get(student.id) ?? null,
				placeInInstitution: placeInInstitutionByStudent.get(student.id) ?? null,
				totalStudents: allStudents.length,
				branding,
				academicConfig: course.institute?.academicConfig,
			});
			writeFileSync(absPath, pdf);

			let report = await this.reportRepo.findOne({
				where: { student: { id: student.id }, course: { id: dto.courseId }, period: { id: dto.periodId }, year: dto.year },
				relations: ['student'],
			});
			if (!report) {
				report = this.reportRepo.create({ institute: course.institute, course, period, year: dto.year, student });
			}
			report.status = PeriodOfficialReportStatus.Generated;
			report.generatedAt = new Date();
			report.generatedBy = user;
			report.filePath = relPath.replace(/\\/g, '/');
			report.fileName = fileName;
			report.sourceSheet = null;
			const saved = await this.reportRepo.save(report);
			generated.push({ id: saved.id, studentId: student.id, fileName: saved.fileName });
		}

		for (const sheet of sheets) {
			sheet.status = PeriodReportSheetStatus.LockedByOfficial;
			sheet.lockedAt = new Date();
			sheet.lockReason = 'OFFICIAL_GENERATED';
			await this.sheetRepo.save(sheet);
		}

		const auditEvent = internal
			? 'OFFICIAL_AUTO_GENERATED'
			: dto.regenerate
				? 'OFFICIAL_REGENERATED'
				: 'OFFICIAL_GENERATED';
		await this.audit(auditEvent, user, {
			instituteId: course.institute.id,
			courseId: dto.courseId,
			periodId: dto.periodId,
			year: dto.year,
			targetId: `course:${dto.courseId}`,
			detail: `generated:${generated.length};missing:${missingSubjectSnapshots.length};autoCreated:${autoCreatedSubjectSnapshots.length};reason:${dto.reason || '-'}`,
		});

		return { generated: generated.length, reports: generated, missingSubjectSnapshots, autoCreatedSubjectSnapshots };
	}

	// Cierre explícito e idempotente de periodos vencidos. GET /status solo consulta.
	// Admin y SuperAdmin pueden generar/finalizar en cualquier momento sin importar la fecha de cierre.
	async finalizeDueReports(dto: GeneratePeriodReportsDto, user: User) {
		const isAdminOrSuper = isSchoolAdmin(user?.rol);
		if (!isAdminOrSuper) {
			const deadline = await this.getCurrentDeadline(dto.courseId, dto.periodId, dto.year, user);
			if (!deadline) {
				throw new BadRequestException('No hay fecha límite configurada para este periodo');
			}
			if (new Date(deadline.deadlineAt).getTime() > Date.now()) {
				throw new BadRequestException('La fecha límite aún no ha vencido');
			}
		}
		const status = await this.getStatus(dto.courseId, dto.periodId, dto.year, user);
		if (status.hasOfficial) {
			return {
				generated: 0,
				alreadyOfficial: true,
				reports: [],
				missingSubjectSnapshots: status.missingSubjectSnapshots,
				autoCreatedSubjectSnapshots: [],
			};
		}
		if (status.missingSubjectSnapshots?.length) {
			throw new BadRequestException({
				message: 'Faltan planillas de asignaturas para cerrar el periodo',
				code: 'MISSING_SUBJECT_SNAPSHOTS',
				missingSubjectSnapshots: status.missingSubjectSnapshots,
			});
		}
		return this.generateReports(
			{
				courseId: dto.courseId,
				periodId: dto.periodId,
				year: dto.year,
			},
			user,
			true,
		);
	}

	/**
	 * Plan 03: consolidado anual por institución (o por curso) con promedios finales
	 * por asignatura, promedio general, puesto por curso/institución e inasistencias.
	 * No genera el PDF: entrega los datos para que el frontend renderice PDF y Excel.
	 */
	async getAnnualReport(dto: AnnualReportQueryDto, user: User) {
		const instituteId = dto.instituteId ?? user?.institute?.id;
		if (!instituteId) throw new BadRequestException('No se pudo resolver la institución');
		if (!isGlobalAdmin(user) && user?.institute?.id !== instituteId) {
			throw new ForbiddenException('No autorizado para esta institución');
		}

		const institute = await this.instituteRepo.findOne({ where: { id: instituteId } });
		if (!institute) throw new NotFoundException('Institute not found');

		const nivelesDesempeno = getPerformanceLevels(institute.academicConfig, dto.year);
		const escalaDesempeno = PERFORMANCE_LEVEL_KEYS.map((key) => {
			const nivel = nivelesDesempeno[key];
			return {
				key,
				label: nivel.label,
				shortLabel: shortPerformanceLabel(nivel, key),
				color: nivel.color,
				min: nivel.min,
				max: nivel.max,
			};
		});

		const periods = await this.periodRepo.find({
			where: { institute: { id: instituteId }, exist: true },
			order: { id: 'ASC' },
		});
		if (!periods.length) throw new BadRequestException('La institución no tiene periodos configurados');

		const courseWhere: any = { institute: { id: instituteId } };
		if (dto.gradeLevelId) courseWhere.educationGradeLevel = { id: dto.gradeLevelId };
		const courses = dto.courseId
			? [await this.getCourse(dto.courseId, user)]
			: await this.courseRepo.find({
					where: courseWhere,
					relations: ['sede', 'institute', 'educationGradeLevel', 'educationGradeLevel.educationLevel'],
					order: { name: 'ASC' },
				});

		const periodIds = periods.map((p) => p.id);
		const students: any[] = [];
		const missingGrades: any[] = [];
		let retiredCount = 0;
		let dropoutCount = 0;
		let graduatedCount = 0;

		for (const course of courses) {
			const areas = await this.getCourseAreas(course.id, dto.year, course.institute);
			const weeklyHoursByArea = await this.getWeeklyHoursByArea(course.id, dto.year);
			const enrollments = await this.userToCourseRepo.find({
				where: { course: { id: course.id }, year: dto.year, rol: 'student' },
				relations: ['user'],
			});

			const sheets = await this.sheetRepo.find({
				where: {
					course: { id: course.id },
					period: { id: In(periodIds) },
					year: dto.year,
				},
				relations: ['period', 'area', 'students', 'students.student'],
			});
			const snapshotByAreaPeriod = new Map<string, number | null>();
			for (const sheet of sheets) {
				if (!sheet.period || !sheet.area) continue;
				for (const row of sheet.students || []) {
					const value = row.reportedAverage ?? row.sourceAverage;
					snapshotByAreaPeriod.set(
						`${sheet.period.id}:${sheet.area.id}:${row.student?.id}`,
						value == null || !Number.isFinite(Number(value)) ? null : Number(value),
					);
				}
			}

			const attendanceByPeriod = new Map<
				number,
				{ hasLessonSessions: boolean; byStudent: Map<number, any> }
			>();
			for (const period of periods) {
				const summary = await this.attendanceService.getPeriodSummary(
					course.id,
					period.id,
					dto.year,
					user,
				);
				attendanceByPeriod.set(period.id, {
					hasLessonSessions: summary.hasLessonSessions,
					byStudent: new Map(summary.students.map((s) => [s.studentId, s])),
				});
			}

			for (const enrollment of enrollments) {
				if (enrollment.enrollmentStatus === EnrollmentStatus.RETIRADO) {
					retiredCount += 1;
					continue;
				}
				// active = false se migró como RETIRADO; solo se incluye si fue marcado DESERTOR.
				if (!enrollment.active && enrollment.enrollmentStatus !== EnrollmentStatus.DESERTOR) {
					retiredCount += 1;
					continue;
				}
				if (enrollment.enrollmentStatus === EnrollmentStatus.DESERTOR) dropoutCount += 1;
				if (enrollment.enrollmentStatus === EnrollmentStatus.EGRESADO) graduatedCount += 1;

				const student = enrollment.user;
				if (!student) continue;

				const fallasPorArea: Record<number, number> = {};
				let llegadasTarde = 0;
				let sinSesiones = true;
				for (const period of periods) {
					const attendance = attendanceByPeriod.get(period.id);
					if (!attendance?.hasLessonSessions) continue;
					sinSesiones = false;
					const row = attendance.byStudent.get(student.id);
					if (!row) continue;
					for (const [areaId, cantidad] of Object.entries(row.fallByArea || {})) {
						const key = Number(areaId);
						fallasPorArea[key] = (fallasPorArea[key] || 0) + Number(cantidad);
					}
					llegadasTarde += Number(row.lateCount || 0);
				}
				const totalFallas = Object.values(fallasPorArea).reduce((sum, n) => sum + n, 0);

				// Nota final por área = media de los 4 periodos del snapshot vigente.
				const areaResultsConNotas = areas.map((area) => {
					const resultado = calcularNotaFinalArea({
						areaId: area.id,
						areaName: area.name,
						periods: periods.map((period) => ({
							periodId: period.id,
							grade:
								snapshotByAreaPeriod.get(`${period.id}:${area.id}:${student.id}`) ?? null,
						})),
					});
					const desempeno = resolvePerformanceLevel(
						resultado.finalGrade,
						institute.academicConfig,
						dto.year,
					);
					return {
						...resultado,
						teacherName: area.teacherName ?? null,
						weeklyHours: weeklyHoursByArea.get(area.id) ?? null,
						fall: sinSesiones ? null : fallasPorArea[area.id] ?? 0,
						desempeno: desempeno
							? {
									key: desempeno.key,
									label: desempeno.label,
									shortLabel: desempeno.shortLabel,
									color: desempeno.color,
								}
							: null,
					};
				});
				const { promedio, missingAreaIds } = calcularPromedioGeneral(areaResultsConNotas);

				for (const area of areaResultsConNotas) {
					for (const periodId of area.missingPeriodIds) {
						const period = periods.find((p) => p.id === periodId);
						missingGrades.push({
							studentId: student.id,
							name: student.name || '',
							lastName: student.lastName || '',
							studentName: this.formatPersonName(student, course.institute),
							courseId: course.id,
							courseName: course.name,
							areaId: area.areaId,
							areaName: area.areaName,
							periodId,
							periodName: period?.name ?? `Periodo ${periodId}`,
						});
					}
				}

				const avisos = [
					enrollment.enrollmentStatus === EnrollmentStatus.DESERTOR ? 'Desertor' : null,
					enrollment.enrollmentStatus === EnrollmentStatus.EGRESADO ? 'Egresado' : null,
					missingAreaIds.length ? 'Notas incompletas' : null,
					sinSesiones ? 'Sin sesiones de clase registradas' : null,
				].filter(Boolean);

				students.push({
					studentId: student.id,
					// `nombre` se conserva por compatibilidad; el frontend usa name/lastName
					// para aplicar el orden configurado por el instituto.
					nombre: this.formatPersonName(student, course.institute) || student.email,
					name: student.name || '',
					lastName: student.lastName || '',
					codigo: student.code ?? null,
					document: student.document ?? null,
					documentType: student.documentType ?? null,
					cursoId: course.id,
					curso: course.name,
					sede: course.sede?.name ?? null,
					gradeLevelName: course.educationGradeLevel?.name ?? null,
					gradeLevelOrder: course.educationGradeLevel?.order ?? null,
					enrollmentStatus: enrollment.enrollmentStatus,
					areas: areaResultsConNotas,
					promedio,
					inasistencias: {
						fallas: sinSesiones ? null : totalFallas,
						llegadasTarde: sinSesiones ? null : llegadasTarde,
						total: sinSesiones ? null : totalFallas + llegadasTarde,
					},
					aviso: avisos.join(' · ') || null,
					puestoCurso: null,
					puestoGrado: null,
					puestoNivel: null,
					puestoInstitucion: null,
				});
			}
		}

		const allInstituteCourses = await this.courseRepo.find({
			where: { institute: { id: instituteId }, exist: true },
			relations: ['educationGradeLevel', 'educationGradeLevel.educationLevel'],
			order: { name: 'ASC' },
		});
		const missingSnapshotCourses: any[] = [];
		const missingByGradeLevel = new Map<number, any[]>();
		const missingByEducationLevel = new Map<number, any[]>();
		for (const c of allInstituteCourses) {
			let courseMissing = false;
			for (const period of periods) {
				const missing = await this.getMissingSubjectSnapshots(c.id, period.id, dto.year, institute);
				if (missing.length) {
					courseMissing = true;
					missingSnapshotCourses.push({
						courseId: c.id,
						courseName: c.name,
						periodId: period.id,
						periodName: period.name,
						missing: missing.map((m) => ({ areaId: m.areaId, areaName: m.areaName })),
					});
				}
			}
			if (courseMissing && c.educationGradeLevel?.id) {
				const arr = missingByGradeLevel.get(c.educationGradeLevel.id) || [];
				arr.push({ courseId: c.id, courseName: c.name });
				missingByGradeLevel.set(c.educationGradeLevel.id, arr);
			}
			if (courseMissing && c.educationGradeLevel?.educationLevel?.id) {
				const elId = c.educationGradeLevel.educationLevel.id;
				const arr = missingByEducationLevel.get(elId) || [];
				arr.push({ courseId: c.id, courseName: c.name });
				missingByEducationLevel.set(elId, arr);
			}
		}

		const institutionRankAvailable = missingSnapshotCourses.length === 0;
		const loadedCourseIds = new Set(courses.map((c) => c.id));
		const extraRankeables: Array<{ studentId: number; promedio: number; cursoId: number; gradeLevelId: number | null; educationLevelId: number | null }> = [];
		for (const c of allInstituteCourses) {
			if (loadedCourseIds.has(c.id)) continue;
			const glId = c.educationGradeLevel?.id ?? null;
			const elId = c.educationGradeLevel?.educationLevel?.id ?? null;
			const gradeAvailable = glId ? !missingByGradeLevel.has(glId) : false;
			const levelAvailable = elId ? !missingByEducationLevel.has(elId) : false;
			if (!institutionRankAvailable && !gradeAvailable && !levelAvailable) continue;
			const areas = await this.getCourseAreas(c.id, dto.year, institute);
			const enrollments = await this.userToCourseRepo.find({
				where: { course: { id: c.id }, year: dto.year, rol: 'student' },
				relations: ['user'],
			});
			const sheets = await this.sheetRepo.find({
				where: { course: { id: c.id }, period: { id: In(periodIds) }, year: dto.year },
				relations: ['period', 'area', 'students', 'students.student'],
			});
			const snapshotByAreaPeriod = new Map<string, number | null>();
			for (const sheet of sheets) {
				if (!sheet.period || !sheet.area) continue;
				for (const row of sheet.students || []) {
					const value = row.reportedAverage ?? row.sourceAverage;
					snapshotByAreaPeriod.set(
						`${sheet.period.id}:${sheet.area.id}:${row.student?.id}`,
						value == null || !Number.isFinite(Number(value)) ? null : Number(value),
					);
				}
			}
			for (const enrollment of enrollments) {
				if (enrollment.enrollmentStatus === EnrollmentStatus.RETIRADO) continue;
				if (!enrollment.active && enrollment.enrollmentStatus !== EnrollmentStatus.DESERTOR) continue;
				const student = enrollment.user;
				if (!student) continue;
				const areaResults = areas.map((area) =>
					calcularNotaFinalArea({
						areaId: area.id,
						areaName: area.name,
						periods: periods.map((period) => ({
							periodId: period.id,
							grade: snapshotByAreaPeriod.get(`${period.id}:${area.id}:${student.id}`) ?? null,
						})),
					}),
				);
				const { promedio } = calcularPromedioGeneral(areaResults);
				if (promedio !== null) {
					extraRankeables.push({ studentId: student.id, promedio, cursoId: c.id, gradeLevelId: glId, educationLevelId: elId });
				}
			}
		}

		const rankeables = [
			...students
				.filter((s) => s.promedio !== null)
				.map((s) => ({
					studentId: s.studentId,
					promedio: s.promedio as number,
					cursoId: s.cursoId,
					gradeLevelId: courses.find((c) => c.id === s.cursoId)?.educationGradeLevel?.id ?? null,
					educationLevelId: courses.find((c) => c.id === s.cursoId)?.educationGradeLevel?.educationLevel?.id ?? null,
				})),
			...extraRankeables,
		];
		const puestosInstitucion = institutionRankAvailable ? asignarPuestos(rankeables) : new Map<number, number>();

		const gradeLevelIds = [...new Set(
			allInstituteCourses.map((c) => c.educationGradeLevel?.id).filter((id): id is number => !!id),
		)];
		const puestosPorGrado = new Map<number, Map<number, number>>();
		const gradeRankAvailability: Record<number, boolean> = {};
		for (const glId of gradeLevelIds) {
			const available = !missingByGradeLevel.has(glId);
			gradeRankAvailability[glId] = available;
			puestosPorGrado.set(
				glId,
				available ? asignarPuestos(rankeables.filter((r) => r.gradeLevelId === glId)) : new Map<number, number>(),
			);
		}

		const educationLevelIds = [...new Set(
			allInstituteCourses.map((c) => c.educationGradeLevel?.educationLevel?.id).filter((id): id is number => !!id),
		)];
		const puestosPorNivel = new Map<number, Map<number, number>>();
		const educationLevelRankAvailability: Record<number, boolean> = {};
		for (const elId of educationLevelIds) {
			const available = !missingByEducationLevel.has(elId);
			educationLevelRankAvailability[elId] = available;
			puestosPorNivel.set(
				elId,
				available ? asignarPuestos(rankeables.filter((r) => r.educationLevelId === elId)) : new Map<number, number>(),
			);
		}

		for (const curso of courses) {
			const puestosCurso = asignarPuestos(rankeables.filter((s) => s.cursoId === curso.id));
			const glId = curso.educationGradeLevel?.id ?? null;
			const elId = curso.educationGradeLevel?.educationLevel?.id ?? null;
			const puestosGrado = glId ? puestosPorGrado.get(glId) : undefined;
			const puestosNivel = elId ? puestosPorNivel.get(elId) : undefined;
			for (const estudiante of students.filter((s) => s.cursoId === curso.id)) {
				estudiante.puestoCurso = puestosCurso.get(estudiante.studentId) ?? null;
				estudiante.puestoGrado = glId && gradeRankAvailability[glId] ? (puestosGrado?.get(estudiante.studentId) ?? null) : null;
				estudiante.puestoNivel = elId && educationLevelRankAvailability[elId] ? (puestosNivel?.get(estudiante.studentId) ?? null) : null;
				estudiante.puestoInstitucion = puestosInstitucion.get(estudiante.studentId) ?? null;
			}
		}

		await this.audit('ANNUAL_REPORT_CONSULTED', user, {
			instituteId,
			courseId: dto.courseId ?? null,
			year: dto.year,
			targetId: `annual:${instituteId}:${dto.year}`,
			detail: `${students.length} estudiantes; ${missingGrades.length} notas faltantes`,
		});

		return {
			institute: { id: institute.id, name: institute.name, nameOrder: institute.nameOrder },
			year: dto.year,
			periods: periods.map((p) => ({ id: p.id, name: p.name })),
			courses: courses.map((c) => ({
				id: c.id,
				name: c.name,
				sede: c.sede?.name ?? null,
				gradeLevelId: c.educationGradeLevel?.id ?? null,
				gradeLevelName: c.educationGradeLevel?.name ?? null,
				educationLevelName: c.educationGradeLevel?.educationLevel?.name ?? null,
			})),
			performanceScale: escalaDesempeno,
			rankAvailability: {
				institution: institutionRankAvailable,
				reason: institutionRankAvailable
					? null
					: 'Faltan planillas de otros cursos; el puesto institucional no se calcula.',
				missingCourses: missingSnapshotCourses,
				byGradeLevel: Object.fromEntries(
					gradeLevelIds.map((glId) => [
						String(glId),
						{
							available: !!gradeRankAvailability[glId],
							missingCourses: missingByGradeLevel.get(glId) || [],
						},
					]),
				),
			},
			students,
			missingGrades,
			totals: {
				students: students.length,
				retired: retiredCount,
				dropouts: dropoutCount,
				graduated: graduatedCount,
				incomplete: new Set(missingGrades.map((m) => m.studentId)).size,
			},
		};
	}

	/** Plan 03: marca matriculado/retirado/desertor para el reporte anual. */
	async updateEnrollmentStatus(dto: UpdateEnrollmentStatusDto, user: User) {
		const course = await this.getCourse(dto.courseId, user);
		const enrollment = await this.userToCourseRepo.findOne({
			where: {
				course: { id: dto.courseId },
				user: { id: dto.studentId },
				year: dto.year,
			},
			relations: ['user'],
		});
		if (!enrollment) throw new NotFoundException('Matrícula no encontrada');

		enrollment.enrollmentStatus = dto.status;
		enrollment.active = dto.status !== EnrollmentStatus.RETIRADO;
		await this.userToCourseRepo.save(enrollment);

		await this.audit('ENROLLMENT_STATUS_UPDATED', user, {
			instituteId: course.institute?.id,
			courseId: dto.courseId,
			year: dto.year,
			studentId: dto.studentId,
			targetId: `enrollment:${enrollment.id}`,
			detail: dto.status,
		});

		return {
			id: enrollment.id,
			studentId: dto.studentId,
			courseId: dto.courseId,
			year: dto.year,
			status: enrollment.enrollmentStatus,
			active: enrollment.active,
		};
	}

	/**
	 * Consolidado por periodo para la vista de informes: promedios, puestos,
	 * inasistencias y disponibilidad de puesto institucional.
	 */
	async getPeriodSummaryReport(dto: PeriodSummaryQueryDto, user: User) {
		const instituteId = dto.instituteId ?? user?.institute?.id;
		if (!instituteId) throw new BadRequestException('No se pudo resolver la institución');
		if (!isGlobalAdmin(user) && user?.institute?.id !== instituteId) {
			throw new ForbiddenException('No autorizado para esta institución');
		}

		const [institute, period] = await Promise.all([
			this.instituteRepo.findOne({ where: { id: instituteId } }),
			this.getPeriod(dto.periodId, user),
		]);
		if (!institute) throw new NotFoundException('Institute not found');

		const nivelesDesempeno = getPerformanceLevels(institute.academicConfig, dto.year);
		const escalaDesempeno = PERFORMANCE_LEVEL_KEYS.map((key) => {
			const nivel = nivelesDesempeno[key];
			return {
				key,
				label: nivel.label,
				shortLabel: shortPerformanceLabel(nivel, key),
				color: nivel.color,
				min: nivel.min,
				max: nivel.max,
			};
		});

		const courseWhere: any = { institute: { id: instituteId }, exist: true };
		if (dto.gradeLevelId) courseWhere.educationGradeLevel = { id: dto.gradeLevelId };
		const allCourses = dto.courseId
			? [await this.getCourse(dto.courseId, user)]
			: await this.courseRepo.find({
					where: courseWhere,
					relations: ['sede', 'institute', 'educationGradeLevel', 'educationGradeLevel.educationLevel'],
					order: { name: 'ASC' },
				});

		// Para puesto institucional se consideran todos los cursos del instituto (o del grado filtrado),
		// no solo el curso seleccionado. Si hay filtro de curso, cargamos los demás solo para ranking.
		const rankingCourses = dto.courseId
			? await this.courseRepo.find({
					where: dto.gradeLevelId
						? { institute: { id: instituteId }, exist: true, educationGradeLevel: { id: dto.gradeLevelId } }
						: { institute: { id: instituteId }, exist: true },
					relations: ['sede', 'institute', 'educationGradeLevel', 'educationGradeLevel.educationLevel'],
					order: { name: 'ASC' },
				})
			: allCourses;

		const students: any[] = [];
		const missingGrades: any[] = [];
		let retiredCount = 0;
		let dropoutCount = 0;
		let graduatedCount = 0;
		const missingSnapshotCourses: any[] = [];

		const buildCourseStudents = async (course: any, forRankingOnly: boolean) => {
			const missingSubjectSnapshots = await this.getMissingSubjectSnapshots(course.id, dto.periodId, dto.year, course.institute);
			if (missingSubjectSnapshots.length > 0) {
				missingSnapshotCourses.push({
					courseId: course.id,
					courseName: course.name,
					gradeLevelId: course.educationGradeLevel?.id ?? null,
					educationLevelId: course.educationGradeLevel?.educationLevel?.id ?? null,
					missing: missingSubjectSnapshots.map((m) => ({ areaId: m.areaId, areaName: m.areaName })),
				});
			}

			const areas = await this.getCourseAreas(course.id, dto.year, course.institute);
			const weeklyHoursByArea = await this.getWeeklyHoursByArea(course.id, dto.year);
			const enrollments = await this.userToCourseRepo.find({
				where: { course: { id: course.id }, year: dto.year, rol: 'student' },
				relations: ['user'],
			});

			const sheets = await this.sheetRepo.find({
				where: { course: { id: course.id }, period: { id: dto.periodId }, year: dto.year },
				relations: ['period', 'area', 'students', 'students.student'],
			});
			const snapshotByArea = new Map<string, number | null>();
			for (const sheet of sheets) {
				if (!sheet.area) continue;
				for (const row of sheet.students || []) {
					const value = row.reportedAverage ?? row.sourceAverage;
					snapshotByArea.set(
						`${sheet.area.id}:${row.student?.id}`,
						value == null || !Number.isFinite(Number(value)) ? null : Number(value),
					);
				}
			}

			const attendance = await this.attendanceService.getPeriodSummary(course.id, dto.periodId, dto.year, user);
			const attendanceByStudent = new Map(attendance.students.map((s) => [s.studentId, s]));
			const sinSesiones = !attendance.hasLessonSessions;

			for (const enrollment of enrollments) {
				if (enrollment.enrollmentStatus === EnrollmentStatus.RETIRADO) {
					if (!forRankingOnly) retiredCount += 1;
					continue;
				}
				if (!enrollment.active && enrollment.enrollmentStatus !== EnrollmentStatus.DESERTOR) {
					if (!forRankingOnly) retiredCount += 1;
					continue;
				}
				if (!forRankingOnly) {
					if (enrollment.enrollmentStatus === EnrollmentStatus.DESERTOR) dropoutCount += 1;
					if (enrollment.enrollmentStatus === EnrollmentStatus.EGRESADO) graduatedCount += 1;
				}

				const student = enrollment.user;
				if (!student) continue;
				const rowAttendance = attendanceByStudent.get(student.id);
				const fallasPorArea = rowAttendance?.fallByArea || {};
				const totalFallas = sinSesiones ? null : Object.values(fallasPorArea).reduce((sum, n) => sum + Number(n || 0), 0);
				const llegadasTarde = sinSesiones ? null : Number(rowAttendance?.lateCount || 0);

				const areaResults = areas.map((area) => {
					const grade = snapshotByArea.get(`${area.id}:${student.id}`) ?? null;
					const missing = grade == null || !Number.isFinite(Number(grade));
					const finalGrade = missing ? null : round2(Number(grade));
					const desempeno = resolvePerformanceLevel(finalGrade, institute.academicConfig, dto.year);
					return {
						areaId: area.id,
						areaName: area.name,
						finalGrade,
						missingPeriodIds: missing ? [dto.periodId] : [],
						teacherName: area.teacherName ?? null,
						weeklyHours: weeklyHoursByArea.get(area.id) ?? null,
						fall: sinSesiones ? null : Number(fallasPorArea[area.id] || 0),
						desempeno: desempeno
							? { key: desempeno.key, label: desempeno.label, shortLabel: desempeno.shortLabel, color: desempeno.color }
							: null,
					};
				});
				const { promedio, missingAreaIds } = calcularPromedioGeneral(areaResults);

				if (!forRankingOnly) {
					for (const area of areaResults) {
						for (const periodId of area.missingPeriodIds) {
							missingGrades.push({
								studentId: student.id,
								name: student.name || '',
								lastName: student.lastName || '',
								studentName: this.formatPersonName(student, course.institute),
								courseId: course.id,
								courseName: course.name,
								areaId: area.areaId,
								areaName: area.areaName,
								periodId,
								periodName: period?.name ?? `Periodo ${periodId}`,
							});
						}
					}
				}

				const avisos = [
					enrollment.enrollmentStatus === EnrollmentStatus.DESERTOR ? 'Desertor' : null,
					enrollment.enrollmentStatus === EnrollmentStatus.EGRESADO ? 'Egresado' : null,
					missingAreaIds.length ? 'Notas incompletas' : null,
					sinSesiones ? 'Sin sesiones de clase registradas' : null,
				].filter(Boolean);

				students.push({
					studentId: student.id,
					nombre: this.formatPersonName(student, course.institute) || student.email,
					name: student.name || '',
					lastName: student.lastName || '',
					codigo: student.code ?? null,
					document: student.document ?? null,
					documentType: student.documentType ?? null,
					cursoId: course.id,
					curso: course.name,
					sede: course.sede?.name ?? null,
					gradeLevelName: course.educationGradeLevel?.name ?? null,
					gradeLevelOrder: course.educationGradeLevel?.order ?? null,
					enrollmentStatus: enrollment.enrollmentStatus,
					areas: forRankingOnly ? undefined : areaResults,
					promedio,
					inasistencias: {
						fallas: totalFallas,
						llegadasTarde,
						total: sinSesiones ? null : Number(totalFallas || 0) + Number(llegadasTarde || 0),
					},
					aviso: avisos.join(' · ') || null,
					puestoCurso: null,
					puestoGrado: null,
					puestoNivel: null,
					puestoInstitucion: null,
					_rankingOnly: forRankingOnly,
				});
			}
		};

		const rankingCourseIds = new Set(rankingCourses.map((c) => c.id));
		for (const course of rankingCourses) {
			const inSelected = allCourses.some((c) => c.id === course.id);
			await buildCourseStudents(course, !inSelected);
		}
		// Si el curso seleccionado no estaba en rankingCourses (no debería pasar), cargarlo.
		for (const course of allCourses) {
			if (!rankingCourseIds.has(course.id)) await buildCourseStudents(course, false);
		}

		const courseGradeLevel = new Map(rankingCourses.map((c) => [c.id, c.educationGradeLevel?.id ?? null]));
		const courseEducationLevel = new Map(rankingCourses.map((c) => [c.id, c.educationGradeLevel?.educationLevel?.id ?? null]));
		const rankeables = students
			.filter((s) => s.promedio !== null)
			.map((s) => ({
				studentId: s.studentId,
				promedio: s.promedio as number,
				cursoId: s.cursoId,
				gradeLevelId: courseGradeLevel.get(s.cursoId) ?? null,
				educationLevelId: courseEducationLevel.get(s.cursoId) ?? null,
			}));
		const institutionRankAvailable = missingSnapshotCourses.length === 0;
		const puestosInstitucion = institutionRankAvailable ? asignarPuestos(rankeables) : new Map<number, number>();

		const gradeLevelIds = [...new Set(rankeables.map((r) => r.gradeLevelId).filter((id): id is number => !!id))];
		const missingByGradeLevel = new Map<number, any[]>();
		const missingByEducationLevel = new Map<number, any[]>();
		for (const m of missingSnapshotCourses) {
			if (m.gradeLevelId) {
				const arr = missingByGradeLevel.get(m.gradeLevelId) || [];
				arr.push({ courseId: m.courseId, courseName: m.courseName });
				missingByGradeLevel.set(m.gradeLevelId, arr);
			}
			if (m.educationLevelId) {
				const arr = missingByEducationLevel.get(m.educationLevelId) || [];
				arr.push({ courseId: m.courseId, courseName: m.courseName });
				missingByEducationLevel.set(m.educationLevelId, arr);
			}
		}
		const puestosPorGrado = new Map<number, Map<number, number>>();
		const gradeRankAvailability: Record<number, boolean> = {};
		for (const glId of gradeLevelIds) {
			const available = !missingByGradeLevel.has(glId);
			gradeRankAvailability[glId] = available;
			puestosPorGrado.set(
				glId,
				available ? asignarPuestos(rankeables.filter((r) => r.gradeLevelId === glId)) : new Map<number, number>(),
			);
		}

		const educationLevelIds = [...new Set(rankeables.map((r) => r.educationLevelId).filter((id): id is number => !!id))];
		const puestosPorNivel = new Map<number, Map<number, number>>();
		const educationLevelRankAvailability: Record<number, boolean> = {};
		for (const elId of educationLevelIds) {
			const available = !missingByEducationLevel.has(elId);
			educationLevelRankAvailability[elId] = available;
			puestosPorNivel.set(
				elId,
				available ? asignarPuestos(rankeables.filter((r) => r.educationLevelId === elId)) : new Map<number, number>(),
			);
		}

		for (const course of rankingCourses) {
			const puestosCurso = asignarPuestos(rankeables.filter((s) => s.cursoId === course.id));
			const glId = course.educationGradeLevel?.id ?? null;
			const elId = course.educationGradeLevel?.educationLevel?.id ?? null;
			const puestosGrado = glId ? puestosPorGrado.get(glId) : undefined;
			const puestosNivel = elId ? puestosPorNivel.get(elId) : undefined;
			for (const estudiante of students.filter((s) => s.cursoId === course.id)) {
				estudiante.puestoCurso = puestosCurso.get(estudiante.studentId) ?? null;
				estudiante.puestoGrado = glId && gradeRankAvailability[glId] ? (puestosGrado?.get(estudiante.studentId) ?? null) : null;
				estudiante.puestoNivel = elId && educationLevelRankAvailability[elId] ? (puestosNivel?.get(estudiante.studentId) ?? null) : null;
				estudiante.puestoInstitucion = puestosInstitucion.get(estudiante.studentId) ?? null;
			}
		}

		const visibleStudents = students.filter((s) => !s._rankingOnly).map(({ _rankingOnly, ...rest }) => rest);

		await this.audit('PERIOD_SUMMARY_CONSULTED', user, {
			instituteId,
			courseId: dto.courseId ?? null,
			periodId: dto.periodId,
			year: dto.year,
			targetId: `period-summary:${instituteId}:${dto.periodId}:${dto.year}`,
			detail: `${visibleStudents.length} estudiantes; institución rank ${institutionRankAvailable ? 'disponible' : 'no disponible'}`,
		});

		return {
			institute: { id: institute.id, name: institute.name, nameOrder: institute.nameOrder },
			year: dto.year,
			period: { id: period.id, name: period.name },
			courses: allCourses.map((c) => ({
				id: c.id,
				name: c.name,
				sede: c.sede?.name ?? null,
				gradeLevelId: c.educationGradeLevel?.id ?? null,
				gradeLevelName: c.educationGradeLevel?.name ?? null,
				educationLevelName: c.educationGradeLevel?.educationLevel?.name ?? null,
			})),
			performanceScale: escalaDesempeno,
			students: visibleStudents,
			missingGrades,
			rankAvailability: {
				course: true,
				institution: institutionRankAvailable,
				reason: institutionRankAvailable
					? null
					: `Faltan planillas en ${missingSnapshotCourses.length} curso(s) para calcular el puesto institucional.`,
				missingCourses: missingSnapshotCourses,
				byGradeLevel: Object.fromEntries(
					gradeLevelIds.map((glId) => [
						String(glId),
						{
							available: !!gradeRankAvailability[glId],
							missingCourses: missingByGradeLevel.get(glId) || [],
						},
					]),
				),
			},
			totals: {
				students: visibleStudents.length,
				retired: retiredCount,
				dropouts: dropoutCount,
				graduated: graduatedCount,
				incomplete: new Set(missingGrades.map((m) => m.studentId)).size,
			},
		};
	}

	/** Descarga todos los boletines oficiales generados del curso/periodo en un solo PDF. */
	async downloadAllPeriodReports(courseId: number, periodId: number, year: number, user: User) {
		const course = await this.getCourse(courseId, user);
		const period = await this.getPeriod(periodId, user);
		const reports = await this.reportRepo.find({
			where: {
				course: { id: courseId },
				period: { id: periodId },
				year,
				status: PeriodOfficialReportStatus.Generated,
			},
			relations: ['student'],
			order: { student: { lastName: 'ASC', name: 'ASC' } },
		});
		if (!reports.length) {
			throw new NotFoundException('No hay boletines oficiales generados para este curso y periodo.');
		}

		const merged = await PDFDocument.create();
		let anexados = 0;
		for (const report of reports) {
			const abs = join(getUploadsDir(), report.filePath);
			if (!existsSync(abs)) continue;
			const bytes = readFileSync(abs);
			try {
				const src = await PDFDocument.load(bytes);
				const pages = await merged.copyPages(src, src.getPageIndices());
				pages.forEach((p) => merged.addPage(p));
				anexados += 1;
			} catch {
				// Omitir PDF corrupto/ilegible; el resto del archivo sigue siendo útil.
			}
		}
		if (!anexados) throw new NotFoundException('No se pudieron leer los boletines generados.');

		const buffer = Buffer.from(await merged.save());
		const slug = String(course.name || `curso-${courseId}`)
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/[^a-zA-Z0-9-]+/g, '_')
			.replace(/^_|_$/g, '');
		const fileName = `Boletines_${slug}_${period.name}_${year}.pdf`;
		await this.audit('PERIOD_REPORTS_DOWNLOAD_ALL', user, {
			instituteId: course.institute?.id,
			courseId,
			periodId,
			year,
			targetId: `course:${courseId}:period:${periodId}:${year}`,
			detail: `${anexados} boletines`,
		});
		return { buffer, fileName };
	}

	async listReports(courseId: number, periodId: number, year: number, user: User) {
		return this.getStatus(courseId, periodId, year, user);
	}

	async listGuardianReports(user: User, studentId?: number, year?: number) {
		const links = await this.userGuardianRepo.find({
			where: { guardian: { id: user.id }, active: true },
			relations: ['student'],
		});
		const linkedIds = links.map((l) => l.student?.id).filter(Boolean);
		if (!linkedIds.length) return [];
		if (studentId && !linkedIds.includes(studentId)) {
			throw new ForbiddenException('No autorizado para consultar informes de este estudiante');
		}
		const targetIds = studentId ? [studentId] : linkedIds;
		const qb = this.reportRepo
			.createQueryBuilder('r')
			.leftJoinAndSelect('r.student', 'student')
			.leftJoinAndSelect('r.course', 'course')
			.leftJoinAndSelect('r.period', 'period')
			.where('student.id IN (:...targetIds)', { targetIds })
			.orderBy('r.year', 'DESC')
			.addOrderBy('period.id', 'ASC')
			.addOrderBy('r.createdAt', 'DESC');
		if (year) qb.andWhere('r.year = :year', { year });
		return qb.getMany();
	}

	async getReportFile(reportId: number, user: User) {
		const report = await this.reportRepo.findOne({
			where: { id: reportId },
			relations: ['course', 'course.institute', 'student', 'period'],
		});
		if (!report) throw new NotFoundException('Report not found');
		if (user.rol === Role.Guardian) {
			const link = await this.userGuardianRepo.findOne({
				where: {
					guardian: { id: user.id },
					student: { id: report.student?.id },
					active: true,
				},
			});
			if (!link) throw new ForbiddenException('No autorizado');
		} else if (user.rol === Role.Student || user.rol === Role.User) {
			if (report.student?.id !== user.id) throw new ForbiddenException('No autorizado');
		} else if (!isGlobalAdmin(user) && user.institute?.id !== report.course.institute.id) {
			throw new ForbiddenException('No autorizado');
		}
		const abs = join(getUploadsDir(), report.filePath);
		if (!existsSync(abs)) throw new NotFoundException('Archivo de informe no encontrado');
		await this.audit('REPORT_DOWNLOADED', user, {
			instituteId: report.course.institute.id,
			courseId: report.course.id,
			periodId: report.period.id,
			year: report.year,
			studentId: report.student?.id,
			targetId: `report:${report.id}`,
		});
		return { abs, fileName: report.fileName };
	}

	async hasGeneratedOfficialReport(courseId: number, periodId: number, year: number) {
		return (await this.reportRepo.count({
			where: {
				course: { id: courseId },
				period: { id: periodId },
				year,
				status: PeriodOfficialReportStatus.Generated,
			},
		})) > 0;
	}

	async assertCanEditReportData(context: { instituteId: number; courseId: number; periodId: number; year: number }, user: User) {
		if (!(await this.hasGeneratedOfficialReport(context.courseId, context.periodId, context.year))) return;
		if (this.canManageOfficial(user)) return;
		const unlock = await this.getActiveUnlock(user, context.instituteId, context.courseId, context.periodId, context.year);
		if (!unlock) {
			throw new ForbiddenException('Los datos están bloqueados por informe oficial. Solicita autorización.');
		}
	}

	async assertCanEditGrades(context: { instituteId: number; courseId: number; periodId: number; year: number }, user: User) {
		if (!(await this.hasGeneratedOfficialReport(context.courseId, context.periodId, context.year))) return;
		if (this.canManageOfficial(user)) return;
		const unlock = await this.getActiveUnlock(user, context.instituteId, context.courseId, context.periodId, context.year);
		if (!unlock) {
			throw new ForbiddenException('Las notas están bloqueadas por informe oficial. Solicita autorización.');
		}
	}

	async auditAttendanceSession(
		user: User,
		data: { instituteId: number; courseId: number; periodId: number; year: number; sessionId: number; detail: string },
	) {
		await this.audit('ATTENDANCE_SESSION_SAVED', user, {
			instituteId: data.instituteId,
			courseId: data.courseId,
			periodId: data.periodId,
			year: data.year,
			targetId: `attendance-session:${data.sessionId}`,
			detail: data.detail,
		});
	}

	private defaultPersonalCodes() {
		return [
			{ code: 1, label: 'Alcanzó un desempeño superior en los logros propuestos.' },
			{ code: 2, label: 'Alcanzó un desempeño alto en los logros propuestos.' },
			{ code: 3, label: 'Alcanzó un desempeño básico en los logros propuestos.' },
			{ code: 4, label: 'Presentó dificultades, pero logró superar los logros con actividades de apoyo.' },
			{ code: 5, label: 'Presentó dificultades en el alcance de los logros propuestos.' },
			{ code: 6, label: 'No alcanzó los logros propuestos a pesar de las actividades de apoyo.' },
			{ code: 7, label: 'No alcanzó los logros por inasistencia.' },
			{ code: 8, label: 'No se presentó a las actividades de evaluación/nivelación.' },
			...Array.from({ length: 12 }, (_, i) => ({ code: i + 9, label: '' })),
		];
	}

	private normalizeCodeItems(codes: any, min = 1, max = 20) {
		const list = Array.isArray(codes) ? codes : [];
		const byCode = new Map<number, string>();
		for (const item of list) {
			const code = Number(item?.code);
			if (!Number.isFinite(code) || code < min || code > max) continue;
			byCode.set(Math.trunc(code), String(item?.label ?? '').trim());
		}
		const out: Array<{ code: number; label: string }> = [];
		for (let code = min; code <= max; code++) out.push({ code, label: byCode.get(code) ?? '' });
		return out;
	}

	private codeRangeForBank(type: ReportCodeBankType) {
		return type === 'AREA' ? { min: 21, max: 220 } : { min: 221, max: 420 };
	}

	private async assertCodeBankAccess(user: User, instituteId: number) {
		if (!this.isStaff(user) && user?.rol !== Role.Teacher) throw new ForbiddenException('No autorizado');
		if (!isGlobalAdmin(user) && user?.institute?.id !== instituteId) throw new ForbiddenException('No autorizado');
	}

	async getReportCodeBanks(user: User, query: { instituteId: number; year: number; type?: ReportCodeBankType; areaId?: number; educationGradeLevelId?: number }) {
		await this.assertCodeBankAccess(user, Number(query.instituteId));
		const where: any = { institute: { id: Number(query.instituteId) }, year: Number(query.year) };
		if (query.type) where.type = query.type;
		if (query.areaId) where.area = { id: Number(query.areaId) };
		if (query.educationGradeLevelId) where.educationGradeLevel = { id: Number(query.educationGradeLevelId) };
		const banks = await this.codeBankRepo.find({
			where,
			relations: ['area', 'educationGradeLevel', 'createdBy', 'closedBy'],
			order: { type: 'ASC', id: 'DESC' },
		});
		return banks.map((b) => ({
			id: b.id,
			year: b.year,
			type: b.type,
			status: b.status,
			areaId: b.area?.id ?? null,
			areaName: b.area?.name ?? null,
			educationGradeLevelId: b.educationGradeLevel?.id ?? null,
			educationGradeLevelName: b.educationGradeLevel?.name ?? null,
			codes: this.normalizeCodeItems(b.codes, this.codeRangeForBank(b.type as ReportCodeBankType).min, this.codeRangeForBank(b.type as ReportCodeBankType).max),
			closedAt: b.closedAt,
			editableUntil: b.editableUntil,
			closedBy: b.closedBy ? this.formatPersonName(b.closedBy) : null,
			createdBy: b.createdBy ? this.formatPersonName(b.createdBy) : null,
			updatedAt: b.updatedAt,
		}));
	}

	async upsertReportCodeBank(user: User, dto: any) {
		const instituteId = Number(dto.instituteId);
		await this.assertCodeBankAccess(user, instituteId);
		const type = String(dto.type || '').toUpperCase() as ReportCodeBankType;
		if (!['AREA', 'GENERAL'].includes(type)) throw new BadRequestException('Tipo de banco inválido');
		const year = Number(dto.year);
		const gradeLevelId = Number(dto.educationGradeLevelId);
		if (!year || !gradeLevelId) throw new BadRequestException('Año y grado son obligatorios');
		const grade = await this.gradeLevelRepo.findOne({ where: { id: gradeLevelId } as any });
		if (!grade) throw new NotFoundException('Grado no encontrado');
		let area: Area | null = null;
		if (type === 'AREA') {
			const areaId = Number(dto.areaId);
			if (!areaId) throw new BadRequestException('El banco de área requiere areaId');
			area = await this.areaRepo.findOne({ where: { id: areaId } as any });
			if (!area) throw new NotFoundException('Área no encontrada');
		}

		let bank: ReportCodeBank | null = null;
		if (dto.id) {
			bank = await this.codeBankRepo.findOne({ where: { id: Number(dto.id) }, relations: ['institute', 'area', 'educationGradeLevel'] });
			if (!bank) throw new NotFoundException('Banco no encontrado');
		} else {
			bank = await this.codeBankRepo.findOne({
				where: {
					institute: { id: instituteId } as any,
					year,
					type,
					area: type === 'AREA' ? ({ id: area.id } as any) : null,
					educationGradeLevel: { id: gradeLevelId } as any,
				} as any,
				relations: ['institute', 'area', 'educationGradeLevel'],
			});
		}

		const editableUntil = dto.editableUntil ? new Date(dto.editableUntil) : (bank?.editableUntil ?? null);
		const isPastDeadline = !!editableUntil && new Date() > editableUntil;
		if (!isSchoolAdmin(user?.rol) && bank && (bank.status === 'CLOSED' || isPastDeadline)) {
			const hasAuth = !!dto.authCode;
			if (!hasAuth) throw new ForbiddenException('El banco está cerrado o la fecha de edición venció. Se requiere autorización para editarlo.');
			await this.invitationsService.consumeOrFail({
				code: String(dto.authCode),
				scope: 'code_bank_edit' as any,
				instituteId,
			} as any, user);
		}

		if (!bank) {
			bank = this.codeBankRepo.create({
				institute: { id: instituteId } as any,
				year,
				type,
				area: type === 'AREA' ? area : null,
				educationGradeLevel: { id: gradeLevelId } as any,
				status: 'OPEN',
				createdBy: user,
				codes: this.normalizeCodeItems(dto.codes, this.codeRangeForBank(type).min, this.codeRangeForBank(type).max),
				editableUntil: editableUntil || null,
			});
		} else {
			bank.codes = this.normalizeCodeItems(dto.codes ?? bank.codes, this.codeRangeForBank(type).min, this.codeRangeForBank(type).max);
			if (dto.editableUntil !== undefined) bank.editableUntil = dto.editableUntil ? new Date(dto.editableUntil) : null;
		}

		const saved = await this.codeBankRepo.save(bank);
		await this.audit('CODE_BANK_UPSERTED', user, {
			instituteId,
			targetId: `code-bank:${saved.id}`,
			detail: `${type}:${year}:grade:${gradeLevelId}${area ? `:area:${area.id}` : ''}`,
		});
		return { id: saved.id, status: saved.status };
	}

	async closeReportCodeBank(user: User, dto: any) {
		if (!this.isStaff(user)) throw new ForbiddenException('Solo coordinación/admin puede cerrar bancos de códigos');
		const bank = await this.codeBankRepo.findOne({ where: { id: Number(dto.id) }, relations: ['institute'] });
		if (!bank) throw new NotFoundException('Banco no encontrado');
		if (!isGlobalAdmin(user) && user.institute?.id !== bank.institute.id) throw new ForbiddenException('No autorizado');
		bank.status = 'CLOSED';
		bank.closedAt = new Date();
		bank.closedBy = user;
		await this.codeBankRepo.save(bank);
		await this.audit('CODE_BANK_CLOSED', user, { instituteId: bank.institute.id, targetId: `code-bank:${bank.id}` });
		return { id: bank.id, status: bank.status };
	}

	async copyReportCodeBank(user: User, dto: any) {
		await this.assertCodeBankAccess(user, Number(dto.instituteId));
		const source = await this.codeBankRepo.findOne({
			where: { id: Number(dto.sourceId) },
			relations: ['institute', 'area', 'educationGradeLevel'],
		});
		if (!source) throw new NotFoundException('Banco origen no encontrado');
		const targetYear = Number(dto.targetYear);
		if (!targetYear) throw new BadRequestException('targetYear es obligatorio');
		const existing = await this.codeBankRepo.findOne({
			where: {
				institute: { id: source.institute.id } as any,
				year: targetYear,
				type: source.type,
				area: source.area ? ({ id: source.area.id } as any) : null,
				educationGradeLevel: source.educationGradeLevel ? ({ id: source.educationGradeLevel.id } as any) : null,
			} as any,
		});
		if (existing) throw new BadRequestException('Ya existe un banco para ese año/alcance');
		const copy = this.codeBankRepo.create({
			institute: source.institute,
			year: targetYear,
			type: source.type,
			area: source.area,
			educationGradeLevel: source.educationGradeLevel,
			status: 'OPEN',
			createdBy: user,
			codes: this.normalizeCodeItems(source.codes, this.codeRangeForBank(source.type as ReportCodeBankType).min, this.codeRangeForBank(source.type as ReportCodeBankType).max),
		});
		const saved = await this.codeBankRepo.save(copy);
		await this.audit('CODE_BANK_COPIED', user, {
			instituteId: source.institute.id,
			targetId: `code-bank:${saved.id}`,
			detail: `from:${source.id}:toYear:${targetYear}`,
		});
		return { id: saved.id, status: saved.status };
	}

	async getSheetPersonalCodes(user: User, sheetId: number) {
		const sheet = await this.sheetRepo.findOne({
			where: { id: Number(sheetId) },
			relations: ['course', 'course.institute'],
		});
		if (!sheet) throw new NotFoundException('Planilla no encontrada');
		if (!isGlobalAdmin(user) && user?.institute?.id !== sheet.course.institute.id) throw new ForbiddenException('No autorizado');
		return { sheetId: sheet.id, codes: this.normalizeCodeItems(sheet.personalCodes || this.defaultPersonalCodes(), 1, 20) };
	}

	async saveSheetPersonalCodes(user: User, sheetId: number, dto: any) {
		const sheet = await this.sheetRepo.findOne({
			where: { id: Number(sheetId) },
			relations: ['course', 'course.institute'],
		});
		if (!sheet) throw new NotFoundException('Planilla no encontrada');
		if (!isGlobalAdmin(user) && user?.institute?.id !== sheet.course.institute.id) throw new ForbiddenException('No autorizado');
		sheet.personalCodes = this.normalizeCodeItems(dto.codes, 1, 20);
		await this.sheetRepo.save(sheet);
		await this.audit('SHEET_PERSONAL_CODES_SAVED', user, {
			instituteId: sheet.course.institute.id,
			courseId: sheet.course.id,
			periodId: (sheet as any).period?.id ?? null,
			year: sheet.year,
			targetId: `sheet:${sheet.id}`,
		});
		return { sheetId: sheet.id, codes: sheet.personalCodes };
	}

	/**
	 * Sábana de notas consolidada (Plan 04):
	 * Reutiliza planillas (PeriodReportSheet), escala institucional, estados de matrícula e inasistencias.
	 * Incluye estudiantes RETIRADO / DESERTOR marcados visualmente, excluidos de promedios y conteos.
	 */
	async getSabanaReport(dto: SabanaQueryDto, user: User) {
		if (!this.isStaff(user) && user?.rol !== Role.Teacher) {
			throw new ForbiddenException('No autorizado');
		}

		const instituteId = dto.instituteId ?? user?.institute?.id;
		if (!instituteId) throw new BadRequestException('No se pudo resolver la institución');
		if (!isGlobalAdmin(user) && user?.institute?.id !== instituteId) {
			throw new ForbiddenException('No autorizado para esta institución');
		}

		const institute = await this.instituteRepo.findOne({ where: { id: instituteId } });
		if (!institute) throw new NotFoundException('Institute not found');

		const periods = await this.periodRepo.find({
			where: { institute: { id: instituteId }, exist: true },
			order: { id: 'ASC' },
		});
		if (!periods.length) throw new BadRequestException('La institución no tiene periodos configurados');

		const mode: 'period' | 'annual' = dto.mode === 'annual' || !dto.periodId ? 'annual' : 'period';
		const selectedPeriod =
			mode === 'period' ? periods.find((p) => p.id === Number(dto.periodId)) ?? (await this.getPeriod(Number(dto.periodId), user)) : null;
		const includeHistory = Boolean(dto.history);
		const periodsToQuery = includeHistory || mode === 'annual' ? periods : [selectedPeriod!];

		const nivelesDesempeno = getPerformanceLevels(institute.academicConfig, dto.year);
		const escalaDesempeno = PERFORMANCE_LEVEL_KEYS.map((key) => {
			const nivel = nivelesDesempeno[key];
			return {
				key,
				label: nivel.label,
				shortLabel: shortPerformanceLabel(nivel, key),
				color: nivel.color,
				min: nivel.min,
				max: nivel.max,
			};
		});

		const courseWhere: any = { institute: { id: instituteId }, exist: true };
		if (dto.sedeId) courseWhere.sede = { id: dto.sedeId };
		if (dto.gradeLevelId) courseWhere.educationGradeLevel = { id: dto.gradeLevelId };
		let courses = dto.courseId
			? [await this.getCourse(dto.courseId, user)]
			: await this.courseRepo.find({
					where: courseWhere,
					relations: ['sede', 'institute', 'educationGradeLevel', 'educationGradeLevel.educationLevel'],
					order: { name: 'ASC' },
				});

		let teacherAreasByCourse: Map<number, Set<number>> | null = null;
		if (user?.rol === Role.Teacher) {
			const assignments = await this.courseAreaTeacherRepo.find({
				where: { teacher: { id: user.id }, year: dto.year, active: true },
				relations: ['course', 'area'],
			});
			teacherAreasByCourse = new Map<number, Set<number>>();
			for (const a of assignments) {
				if (!a.course?.id || !a.area?.id) continue;
				const set = teacherAreasByCourse.get(a.course.id) || new Set<number>();
				set.add(a.area.id);
				teacherAreasByCourse.set(a.course.id, set);
			}
			courses = courses.filter((c) => teacherAreasByCourse!.has(c.id));
		}

		const columnMap = new Map<number, { areaId: number; areaName: string; generatedCount: number; expectedCount: number }>();
		const students: any[] = [];
		let retiredCount = 0;
		let dropoutCount = 0;
		let activeCount = 0;
		let totalAreasPerdidas = 0;
		let totalNotasFaltantes = 0;
		let totalPlanillasFaltantes = 0;

		const periodIdsToQuery = periodsToQuery.map((p) => p.id);

		for (const course of courses) {
			let areas = await this.getCourseAreas(course.id, dto.year, institute);
			if (teacherAreasByCourse) {
				const allowed = teacherAreasByCourse.get(course.id) || new Set<number>();
				areas = areas.filter((a) => allowed.has(a.id));
			}

			const enrollments = await this.userToCourseRepo.find({
				where: { course: { id: course.id }, year: dto.year, rol: 'student' },
				relations: ['user'],
			});
			if (!enrollments.length) continue;

			const sheets = periodIdsToQuery.length
				? await this.sheetRepo.find({
						where: {
							course: { id: course.id },
							period: { id: In(periodIdsToQuery) },
							year: dto.year,
						},
						relations: ['period', 'area', 'students', 'students.student'],
					})
				: [];

			const sheetAreaIds = new Set(sheets.map((s) => s.area?.id).filter(Boolean));
			areas = areas.filter((a) => a.teacherId !== null || sheetAreaIds.has(a.id));

			const generatedSheets = new Set<string>();
			const snapshotMap = new Map<string, number | null>();
			for (const sheet of sheets) {
				if (!sheet.period?.id || !sheet.area?.id) continue;
				generatedSheets.add(`${sheet.period.id}:${sheet.area.id}`);
				for (const row of sheet.students || []) {
					const value = row.reportedAverage ?? row.sourceAverage;
					snapshotMap.set(
						`${sheet.period.id}:${sheet.area.id}:${row.student?.id}`,
						value == null || !Number.isFinite(Number(value)) ? null : Number(value),
					);
				}
			}

			for (const area of areas) {
				const col = columnMap.get(area.id) || {
					areaId: area.id,
					areaName: area.name,
					generatedCount: 0,
					expectedCount: 0,
				};
				const allPeriodsGenerated = periodsToQuery.every((p) => generatedSheets.has(`${p.id}:${area.id}`));
				col.expectedCount += 1;
				if (allPeriodsGenerated) col.generatedCount += 1;
				columnMap.set(area.id, col);
			}

			const attendanceByPeriod = new Map<number, { hasLessonSessions: boolean; byStudent: Map<number, any> }>();
			for (const p of periodsToQuery) {
				const summary = await this.attendanceService.getPeriodSummary(course.id, p.id, dto.year, user);
				attendanceByPeriod.set(p.id, {
					hasLessonSessions: summary.hasLessonSessions,
					byStudent: new Map(summary.students.map((s) => [s.studentId, s])),
				});
			}

			for (const enrollment of enrollments) {
				const student = enrollment.user;
				if (!student) continue;
				if (student.rol && student.rol !== Role.Student && student.rol !== Role.User) {
					continue;
				}

				const retirado =
					enrollment.enrollmentStatus === EnrollmentStatus.RETIRADO ||
					(!enrollment.active && enrollment.enrollmentStatus !== EnrollmentStatus.DESERTOR);
				const desertor = enrollment.enrollmentStatus === EnrollmentStatus.DESERTOR;
				const excluido = retirado || desertor;

				if (retirado) retiredCount += 1;
				else if (desertor) dropoutCount += 1;
				else activeCount += 1;

				let totalFallas = 0;
				let llegadasTarde = 0;
				let sinSesiones = true;
				const fallasPorAreaTotal: Record<number, number> = {};

				for (const p of periodsToQuery) {
					if (mode === 'period' && !includeHistory && p.id !== selectedPeriod!.id) continue;
					const att = attendanceByPeriod.get(p.id);
					if (!att?.hasLessonSessions) continue;
					sinSesiones = false;
					const rowAtt = att.byStudent.get(student.id);
					if (!rowAtt) continue;
					for (const [aId, cnt] of Object.entries(rowAtt.fallByArea || {})) {
						const k = Number(aId);
						fallasPorAreaTotal[k] = (fallasPorAreaTotal[k] || 0) + Number(cnt || 0);
						totalFallas += Number(cnt || 0);
					}
					llegadasTarde += Number(rowAtt.lateCount || 0);
				}

				const areaCells: Record<number, any> = {};
				const areaResultsForAvg: Array<{ areaId: number; finalGrade: number | null; missingPeriodIds: number[] }> = [];

				for (const area of areas) {
					let grade: number | null = null;
					let sheetGenerated = false;

					if (mode === 'period' && selectedPeriod) {
						const raw = snapshotMap.get(`${selectedPeriod.id}:${area.id}:${student.id}`) ?? null;
						grade = raw == null || !Number.isFinite(Number(raw)) ? null : round2(Number(raw));
						sheetGenerated = generatedSheets.has(`${selectedPeriod.id}:${area.id}`);
					} else {
						const res = calcularNotaFinalArea({
							areaId: area.id,
							areaName: area.name,
							periods: periods.map((p) => ({
								periodId: p.id,
								grade: snapshotMap.get(`${p.id}:${area.id}:${student.id}`) ?? null,
							})),
						});
						grade = res.finalGrade;
						sheetGenerated = periods.every((p) => generatedSheets.has(`${p.id}:${area.id}`));
					}

					const desempeno = resolvePerformanceLevel(grade, institute.academicConfig, dto.year);
					const lost = desempeno?.key === 'bajo';

					let history: Record<string, any> | undefined;
					if (includeHistory) {
						history = {};
						for (const p of periods) {
							const pRaw = snapshotMap.get(`${p.id}:${area.id}:${student.id}`) ?? null;
							const pGrade = pRaw == null || !Number.isFinite(Number(pRaw)) ? null : round2(Number(pRaw));
							const pDesempeno = resolvePerformanceLevel(pGrade, institute.academicConfig, dto.year);
							const pSheetGen = generatedSheets.has(`${p.id}:${area.id}`);
							const pAtt = attendanceByPeriod.get(p.id);
							const pAttStudent = pAtt?.byStudent.get(student.id);
							const pFallas = pAtt?.hasLessonSessions ? Number(pAttStudent?.fallByArea?.[area.id] || 0) : null;
							history[String(p.id)] = {
								grade: pGrade,
								sheetGenerated: pSheetGen,
								fallas: pFallas,
								desempeno: pDesempeno
									? { key: pDesempeno.key, label: pDesempeno.label, shortLabel: pDesempeno.shortLabel, color: pDesempeno.color }
									: null,
							};
						}
					}

					areaCells[area.id] = {
						areaId: area.id,
						areaName: area.name,
						grade,
						sheetGenerated,
						lost,
						fallas: sinSesiones ? null : fallasPorAreaTotal[area.id] ?? 0,
						desempeno: desempeno
							? { key: desempeno.key, label: desempeno.label, shortLabel: desempeno.shortLabel, color: desempeno.color }
							: null,
						...(history ? { history } : {}),
					};

					areaResultsForAvg.push({
						areaId: area.id,
						finalGrade: grade,
						missingPeriodIds: grade === null ? [1] : [],
					});
				}

				const areasPerdidas = excluido ? 0 : Object.values(areaCells).filter((c: any) => c.lost).length;
				const notasFaltantes = excluido ? 0 : Object.values(areaCells).filter((c: any) => c.grade === null).length;
				const planillasFaltantes = excluido ? 0 : Object.values(areaCells).filter((c: any) => !c.sheetGenerated).length;

				if (!excluido) {
					totalAreasPerdidas += areasPerdidas;
					totalNotasFaltantes += notasFaltantes;
					totalPlanillasFaltantes += planillasFaltantes;
				}

				const { promedio } = excluido ? { promedio: null } : calcularPromedioGeneral(areaResultsForAvg);
				const gradedValues = excluido
					? []
					: Object.values(areaCells)
							.map((c: any) => c.grade)
							.filter((g): g is number => g !== null && Number.isFinite(Number(g)));
				const promedioParcial = gradedValues.length
					? round2(gradedValues.reduce((s, g) => s + g, 0) / gradedValues.length)
					: null;
				const promedioDesempeno = resolvePerformanceLevel(promedio ?? promedioParcial, institute.academicConfig, dto.year);

				students.push({
					studentId: student.id,
					nombre: this.formatPersonName(student, institute) || student.email,
					name: student.name || '',
					lastName: student.lastName || '',
					codigo: student.code ?? null,
					cursoId: course.id,
					curso: course.name,
					gradeLevelId: course.educationGradeLevel?.id ?? null,
					gradeLevelName: course.educationGradeLevel?.name ?? null,
					gradeLevelOrder: course.educationGradeLevel?.order ?? null,
					enrollmentStatus: enrollment.enrollmentStatus,
					retirado,
					desertor,
					excluido,
					areas: areaCells,
					areasPerdidas,
					notasFaltantes,
					planillasFaltantes,
					promedio,
					promedioParcial,
					promedioDesempeno: promedioDesempeno
						? {
								key: promedioDesempeno.key,
								label: promedioDesempeno.label,
								shortLabel: promedioDesempeno.shortLabel,
								color: promedioDesempeno.color,
							}
						: null,
					inasistencias: {
						fallas: sinSesiones ? null : totalFallas,
						llegadasTarde: sinSesiones ? null : llegadasTarde,
						total: sinSesiones ? null : totalFallas + llegadasTarde,
					},
				});
			}
		}

		students.sort((a, b) => {
			const orderA = a.gradeLevelOrder ?? 9999;
			const orderB = b.gradeLevelOrder ?? 9999;
			if (orderA !== orderB) return orderA - orderB;
			const courseCmp = String(a.curso || '').localeCompare(String(b.curso || ''), 'es');
			if (courseCmp !== 0) return courseCmp;
			return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
		});

		const columns = Array.from(columnMap.values())
			.map((c) => ({
				areaId: c.areaId,
				areaName: c.areaName,
				allSheetsGenerated: c.expectedCount > 0 && c.generatedCount === c.expectedCount,
				missingSheetsCount: c.expectedCount - c.generatedCount,
			}))
			.sort((a, b) => a.areaName.localeCompare(b.areaName, 'es'));

		const activeAverages = students
			.filter((s) => !s.excluido && (s.promedio ?? s.promedioParcial) !== null)
			.map((s) => Number(s.promedio ?? s.promedioParcial));
		const promedioGeneral = activeAverages.length
			? round2(activeAverages.reduce((sum, v) => sum + v, 0) / activeAverages.length)
			: null;

		return {
			instituteId: institute.id,
			instituteName: institute.name,
			year: dto.year,
			mode,
			includeHistory,
			period: selectedPeriod ? { id: selectedPeriod.id, name: selectedPeriod.name } : null,
			periods: periods.map((p) => ({ id: p.id, name: p.name })),
			escalaDesempeno,
			columns,
			students,
			summary: {
				totalStudents: students.length,
				activeStudents: activeCount,
				retiredCount,
				dropoutCount,
				totalAreasPerdidas,
				totalNotasFaltantes,
				totalPlanillasFaltantes,
				promedioGeneral,
			},
		};
	}

	async getRankingsReport(dto: RankingsQueryDto, user: User) {
		const sabana = await this.getSabanaReport(dto, user);
		const targetAreaId = dto.areaId ? Number(dto.areaId) : null;
		const includePartial = Boolean(dto.includePartial);

		const candidatos = (sabana.students || [])
			.filter((s: any) => !s.excluido)
			.map((s: any) => {
				let score: number | null = null;
				if (targetAreaId) {
					const cell = s.areas?.[targetAreaId] ?? s.areas?.[String(targetAreaId)];
					score = cell?.nota != null && Number.isFinite(Number(cell.nota)) ? round2(Number(cell.nota)) : null;
				} else {
					const raw = includePartial ? (s.promedio ?? s.promedioParcial) : s.promedio;
					score = raw != null && Number.isFinite(Number(raw)) ? round2(Number(raw)) : null;
				}
				return { student: s, score };
			})
			.filter((item) => item.score !== null) as Array<{ student: any; score: number }>;

		const puestosMap = asignarPuestos(
			candidatos.map((c) => ({ studentId: Number(c.student.id), promedio: c.score })),
		);

		const rankings = candidatos
			.map((c) => {
				const s = c.student;
				const perf = resolvePerformanceLevel(c.score, undefined, dto.year);
				return {
					puesto: puestosMap.get(Number(s.id)) ?? null,
					studentId: Number(s.id),
					nombre: s.nombre,
					documento: s.documento ?? null,
					cursoId: s.cursoId,
					curso: s.curso,
					sede: s.sede ?? null,
					promedio: c.score,
					esParcial: !targetAreaId && s.promedio == null && s.promedioParcial != null,
					areasPerdidas: s.areasPerdidas ?? 0,
					notasFaltantes: s.notasFaltantes ?? 0,
					desempeno: s.promedioDesempeno ?? (perf ? {
						key: perf.key,
						label: perf.label,
						shortLabel: perf.shortLabel,
						color: perf.color,
					} : null),
					estado: s.notasFaltantes > 0 ? 'Incompleto' : 'Completo',
				};
			})
			.sort((a, b) => {
				const pa = a.puesto ?? 999999;
				const pb = b.puesto ?? 999999;
				if (pa !== pb) return pa - pb;
				return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
			});

		const limit = dto.limit && dto.limit > 0 ? Number(dto.limit) : null;
		const items = limit ? rankings.slice(0, limit) : rankings;

		return {
			instituteId: sabana.instituteId,
			instituteName: sabana.instituteName,
			year: sabana.year,
			mode: sabana.mode,
			period: sabana.period,
			periods: sabana.periods,
			areaId: targetAreaId,
			columns: sabana.columns,
			escalaDesempeno: sabana.escalaDesempeno,
			totalRanked: rankings.length,
			rankings: items,
			summary: sabana.summary,
		};
	}
}
