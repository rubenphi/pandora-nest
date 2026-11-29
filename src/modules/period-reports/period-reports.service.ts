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
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { getUploadsDir } from '../../common/utils/paths.util';
import { Role } from '../auth/roles.decorator';
import { User } from '../users/user.entity';
import { Course } from '../courses/course.entity';
import { Period } from '../periods/period.entity';
import { Institute } from '../institutes/institute.entity';
import { Area } from '../areas/area.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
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
import { SetPeriodDeadlineDto } from './dto/set-period-deadline.dto';
import { SubmitPeriodReportSheetDto } from './dto/submit-period-report-sheet.dto';
import { GeneratePeriodReportsDto } from './dto/generate-period-reports.dto';
import { UnlockPeriodReportsDto } from './dto/unlock-period-reports.dto';
import { UpdateSheetStudentDto } from './dto/update-sheet-student.dto';

const STAFF_ROLES = [Role.Admin, Role.Director, Role.Coordinator];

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
		@InjectRepository(CourseAreaTeacher)
		private readonly courseAreaTeacherRepo: Repository<CourseAreaTeacher>,
		@InjectRepository(Area)
		private readonly areaRepo: Repository<Area>,
		@Inject(forwardRef(() => GradesService))
		private readonly gradesService: GradesService,
		private readonly invitationsService: InvitationsService,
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
			relations: ['institute'],
		});
		if (!course) throw new NotFoundException('Course not found');
		if (user?.rol !== Role.Admin && user?.institute?.id !== course.institute?.id) {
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
		if (user?.rol !== Role.Admin && user?.institute?.id !== period.institute?.id) {
			throw new ForbiddenException('No autorizado para este periodo');
		}
		return period;
	}

	async setDeadline(dto: SetPeriodDeadlineDto, user: User) {
		if (!this.canManageOfficial(user)) throw new ForbiddenException('No autorizado');
		const institute = await this.instituteRepo.findOneBy({ id: dto.instituteId });
		if (!institute) throw new NotFoundException('Institute not found');
		const period = await this.getPeriod(dto.periodId, user);
		if (user?.rol !== Role.Admin && user?.institute?.id !== dto.instituteId) {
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
		const effectiveInstituteId = user?.rol === Role.Admin ? instituteId : user?.institute?.id;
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

	private async getMissingSubjectSnapshots(courseId: number, periodId: number, year: number) {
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
				teacherName: `${a.teacher.name || ''} ${a.teacher.lastName || ''}`.trim() || a.teacher.email || `Docente ${a.teacher.id}`,
			}));
		const seen = new Set<string>();
		return missing.filter((m) => {
			const k = `${m.areaId}`;
			if (seen.has(k)) return false;
			seen.add(k);
			return true;
		});
	}

	private async getCourseAreas(courseId: number, year: number) {
		const assignments = await this.courseAreaTeacherRepo.find({
			where: { course: { id: courseId }, year, active: true },
			relations: ['area', 'teacher'],
		});
		const seen = new Set<number>();
		return assignments
			.filter((a) => a.area?.id)
			.filter((a) => { if (seen.has(a.area.id)) return false; seen.add(a.area.id); return true; })
			.map((a) => ({ id: a.area.id, name: a.area.name, teacherId: a.teacher?.id ?? null, teacherName: a.teacher ? `${a.teacher.name || ''} ${a.teacher.lastName || ''}`.trim() : null }));
	}

	private async computeAverages(courseId: number, periodId: number, year: number, areaId?: number) {
		const averages = await this.gradesService.getStudentAverages(courseId, periodId, year);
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
		let hasOfficial = reports.some((r) => r.status === PeriodOfficialReportStatus.Generated);
		const now = Date.now();
		const deadlinePassed = deadline ? new Date(deadline.deadlineAt).getTime() < now : false;
		const missingSubjectSnapshots = await this.getMissingSubjectSnapshots(courseId, periodId, year);
		if (deadlinePassed && !hasOfficial && missingSubjectSnapshots.length === 0) {
			await this.generateReports({ courseId, periodId, year } as any, user, true);
			reports = await this.reportRepo.find({
				where: { course: { id: courseId }, period: { id: periodId }, year },
				relations: ['student', 'generatedBy'],
			});
			hasOfficial = reports.some((r) => r.status === PeriodOfficialReportStatus.Generated);
		}
		const unlock = await this.getActiveUnlock(user, course.institute.id, courseId, periodId, year);
		const currentAverages = await this.computeAverages(courseId, periodId, year, areaId);
		const discrepancies = (sheet?.students || []).map((s) => {
			const current = currentAverages.get(s.student.id) ?? null;
			const reported = s.reportedAverage;
			const mismatch = reported != null && current != null ? Math.abs(Number(reported) - Number(current)) > 0.01 : reported != current;
			return {
				studentId: s.student.id,
				reportedAverage: reported,
				currentAverage: current,
				mismatch,
				editedByCoordinator: s.editedByCoordinator,
			};
		});

		return {
			courseId,
			periodId,
			year,
			areaId: areaId ?? null,
			deadline: deadline?.deadlineAt ?? null,
			deadlinePassed,
			hasOfficial,
			canManageOfficial: this.canManageOfficial(user),
			isStaff: this.isStaff(user),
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
							reportedAverage: s.reportedAverage,
							sourceAverage: s.sourceAverage,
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
			})),
			reports: reports.map((r) => ({
				id: r.id,
				studentId: r.student?.id,
				studentName: r.student ? `${r.student.name || ''} ${r.student.lastName || ''}`.trim() : undefined,
				status: r.status,
				generatedAt: r.generatedAt,
				fileName: r.fileName,
			})),
			discrepancies,
		};
	}

	async submitSheet(dto: SubmitPeriodReportSheetDto, user: User) {
		const course = await this.getCourse(dto.courseId, user);
		await this.getPeriod(dto.periodId, user);
		const area = await this.areaRepo.findOne({ where: { id: dto.areaId } as any });
		if (!area) throw new NotFoundException('Area not found');
		const status = await this.getStatus(dto.courseId, dto.periodId, dto.year, user, dto.areaId);
		const isStaff = this.isStaff(user);
		const unlock = status.unlock;
		const hasAuth = !!dto.authCode;
		if (status.deadlinePassed && !isStaff && !unlock && !hasAuth) {
			throw new BadRequestException('La fecha límite ya venció para enviar la planilla de promedios');
		}
		if (status.hasOfficial && !isStaff && !unlock) {
			if (hasAuth) {
				await this.unlock({ courseId: dto.courseId, periodId: dto.periodId, year: dto.year, code: dto.authCode }, user);
			} else {
				throw new BadRequestException('El informe oficial ya fue generado. Se requiere autorización para reenviar.');
			}
		}
		if (hasAuth && !unlock) {
			await this.unlock({ courseId: dto.courseId, periodId: dto.periodId, year: dto.year, code: dto.authCode }, user).catch(() => undefined);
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
		const byId = new Map((dto.students || []).map((s) => [Number(s.studentId), s]));
		await this.sheetStudentRepo.delete({ sheet: { id: sheet.id } as any });
		const rows: PeriodReportSheetStudent[] = [];
		for (const student of students) {
			const incoming = byId.get(student.id);
			const sourceAverage = currentAverages.has(student.id) ? currentAverages.get(student.id) : null;
			const reportedAverage = incoming?.reportedAverage !== undefined ? incoming.reportedAverage : sourceAverage;
			rows.push(
				this.sheetStudentRepo.create({
					sheet,
					student,
					reportedAverage: reportedAverage == null ? null : Number(reportedAverage),
					sourceAverage: sourceAverage == null ? null : Number(sourceAverage),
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

		// El snapshot por asignatura no regenera el boletín oficial completo por sí solo.
		return this.getStatus(dto.courseId, dto.periodId, dto.year, user);
	}

	async updateSheetStudent(sheetId: number, studentId: number, dto: UpdateSheetStudentDto, user: User) {
		if (!this.isStaff(user)) throw new ForbiddenException('Solo coordinación/admin puede editar snapshot');
		const sheet = await this.sheetRepo.findOne({
			where: { id: sheetId },
			relations: ['course', 'course.institute', 'period', 'students', 'students.student'],
		});
		if (!sheet) throw new NotFoundException('Sheet not found');
		if (user.rol !== Role.Admin && user.institute?.id !== sheet.course.institute.id) throw new ForbiddenException('No autorizado');
		const row = sheet.students.find((s) => s.student?.id === Number(studentId));
		if (!row) throw new NotFoundException('Student not found in sheet');
		row.reportedAverage = dto.reportedAverage == null ? null : Number(dto.reportedAverage);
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
			detail: String(row.reportedAverage),
		});
		return row;
	}

	private safeText(v: any) {
		return String(v ?? '').replace(/\s+/g, ' ').trim();
	}
	private getPerformanceLabel(avg: number | null) {
		if (avg == null || !Number.isFinite(Number(avg))) return '';
		const n = Number(avg);
		if (n < 3) return 'BAJO';
		if (n < 4) return 'BÁSICO';
		if (n < 4.6) return 'ALTO';
		return 'SUPERIOR';
	}

	private async buildPdf(report: {
		instituteName: string;
		courseName: string;
		periodName: string;
		year: number;
		studentName: string;
		studentDocument?: string | null;
		studentCode?: string | null;
		sede?: string | null;
		areas: Array<{ areaName: string; average: number | null; teacherName?: string | null; fromSnapshot: boolean; autoCreated?: boolean }>;
		generalAverage: number | null;
		generatedAt: Date;
		place?: number | null;
		totalStudents?: number | null;
	}) {
		const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait' });
		const pageW = doc.internal.pageSize.getWidth();
		const pageH = doc.internal.pageSize.getHeight();
		const m = 10;
		const contentW = pageW - m * 2;
		let y = m;

		// Header
		doc.setDrawColor(119); doc.setLineWidth(0.2);
		doc.rect(m, y, contentW, 26);
		doc.line(m + contentW * 0.15, y, m + contentW * 0.15, y + 26);
		doc.line(m + contentW * 0.80, y, m + contentW * 0.80, y + 26);

		const centerX = m + contentW * 0.475;
		doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
		doc.text(this.safeText(report.instituteName || 'INSTITUCIÓN EDUCATIVA').toUpperCase(), centerX, y + 5.5, { align: 'center', maxWidth: contentW * 0.62 });
		doc.setFontSize(8.5); doc.setFont('helvetica', 'normal');
		doc.text('', centerX, y + 9.5, { align: 'center' }); // municipio/depto si existe en modelo
		doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5);
		doc.text('INFORME VALORATIVO', centerX, y + 15, { align: 'center' });
		doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
		doc.text(this.safeText(report.generatedAt.toISOString().slice(0, 10)), centerX, y + 20, { align: 'center' });

		const qrX = m + contentW * 0.80;
		doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2);
		doc.text(this.safeText(report.periodName || 'Informe'), qrX + contentW * 0.1, y + 4, { align: 'center', maxWidth: contentW * 0.18 });
		doc.setDrawColor(119); doc.rect(qrX + 3, y + 5, contentW * 0.2 - 6, 16);
		try {
			const qrData = await QRCode.toDataURL(`pandora:report|${report.year}|${this.safeText(report.courseName)}|${this.safeText(report.periodName)}|${this.safeText(report.studentName)}`, { margin: 0, width: 100 });
			doc.addImage(qrData, 'PNG', qrX + 6.5, y + 6.2, 13, 13);
		} catch {}
		doc.setFont('helvetica', 'normal'); doc.setFontSize(5.5);
		doc.text('Scanee el Código para Más Información', qrX + contentW * 0.1, y + 24.5, { align: 'center', maxWidth: contentW * 0.18 });

		y += 28;
		// Student info
		const infoH = 11;
		doc.setDrawColor(119); doc.rect(m, y, contentW, infoH);
		doc.line(m, y + infoH / 2, m + contentW, y + infoH / 2);
		const c1 = contentW * 0.52, c2 = contentW * 0.33, c3 = contentW * 0.15;
		doc.line(m + c1, y, m + c1, y + infoH);
		doc.line(m + c1 + c2, y, m + c1 + c2, y + infoH / 2);
		doc.line(m + c1 + c2, y + infoH / 2, m + c1 + c2, y + infoH);
		doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(0);
		doc.setFont('helvetica', 'bold'); doc.text('Estudiante:', m + 1.5, y + 4); doc.setFont('helvetica', 'normal'); doc.text(this.safeText(report.studentName), m + 18, y + 4, { maxWidth: c1 - 19 });
		doc.setFont('helvetica', 'bold'); doc.text('Grado:', m + c1 + 1.5, y + 4); doc.setFont('helvetica', 'normal'); doc.text(this.safeText(report.courseName), m + c1 + 12, y + 4, { maxWidth: c2 - 13 });
		doc.setFont('helvetica', 'bold'); doc.text('Código:', m + c1 + c2 + 1.5, y + 4); doc.setFont('helvetica', 'normal'); doc.text(this.safeText(report.studentCode || ''), m + c1 + c2 + 12, y + 4, { maxWidth: c3 - 13 });
		doc.setFont('helvetica', 'bold'); doc.text('Documento:', m + 1.5, y + 9.5); doc.setFont('helvetica', 'normal'); doc.text(this.safeText(report.studentDocument || ''), m + 19, y + 9.5, { maxWidth: c1 - 20 });
		doc.setFont('helvetica', 'bold'); doc.text('Sede:', m + c1 + 1.5, y + 9.5); doc.setFont('helvetica', 'normal'); doc.text(this.safeText(report.sede || ''), m + c1 + 10, y + 9.5, { maxWidth: c2 - 11 });
		doc.setFont('helvetica', 'bold'); doc.text('Página:', m + c1 + c2 + 1.5, y + 9.5); doc.setFont('helvetica', 'normal'); doc.text('1 de 1', m + c1 + c2 + 12, y + 9.5);

		y += infoH + 2;

		// Grades table - 5 columns for Primer Informe
		const cols = [
			{ label: 'ÁREAS / ASIGNATURAS', w: contentW * 0.65, align: 'left' as const },
			{ label: 'Fall', w: contentW * 0.07, align: 'center' as const },
			{ label: 'IHS', w: contentW * 0.07, align: 'center' as const },
			{ label: 'Nota', w: contentW * 0.09, align: 'center' as const },
			{ label: 'Desempeño', w: contentW * 0.12, align: 'center' as const },
		];
		const drawTableHeader = () => {
			let x = m;
			doc.setFillColor(242, 242, 242); doc.setDrawColor(119); doc.setLineWidth(0.2);
			doc.rect(m, y, contentW, 5.5, 'FD');
			doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(0);
			for (const col of cols) {
				doc.rect(x, y, col.w, 5.5);
				const tx = col.align === 'left' ? x + 2 : x + col.w / 2;
				doc.text(col.label, tx, y + 3.8, { align: col.align, maxWidth: col.w - 2 });
				x += col.w;
			}
			y += 5.5;
		};
		drawTableHeader();

		const ensureSpace = (h: number) => {
			if (y + h > pageH - 42) { doc.addPage(); y = m; drawTableHeader(); }
		};

		for (const area of report.areas) {
			ensureSpace(10);
			const rowH = 5.5;
			let x = m;
			doc.setFillColor(251, 251, 251); doc.setDrawColor(221); doc.setLineWidth(0.15);
			doc.rect(m, y, contentW, rowH, 'FD');
			for (const col of cols) { doc.rect(x, y, col.w, rowH); x += col.w; }
			const avg = area.average;
			const perf = this.getPerformanceLabel(avg);
			const isLow = avg != null && Number(avg) < 3;
			doc.setFont('helvetica', 'bold'); doc.setFontSize(7.8); doc.setTextColor(0);
			doc.text(this.safeText(area.areaName), m + 2, y + 3.8, { maxWidth: cols[0].w - 3 });
			doc.setFont('helvetica', 'normal');
			const values = ['', '', avg == null ? '' : Number(avg).toFixed(1), perf];
			for (let i = 1; i < cols.length; i++) {
				const cx = m + cols.slice(0, i).reduce((s, cc) => s + cc.w, 0);
				const col = cols[i];
				if (isLow && (i === 3 || i === 4)) {
					doc.setFillColor(229, 34, 19); doc.rect(cx, y, col.w, rowH, 'F');
					doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold');
				} else {
					doc.setTextColor(0); doc.setFont('helvetica', i === 3 ? 'bold' : 'normal');
				}
				doc.text(String(values[i - 1] ?? ''), cx + col.w / 2, y + 3.8, { align: 'center', maxWidth: col.w - 1 });
			}
			doc.setTextColor(0); doc.setFont('helvetica', 'normal');
			y += rowH;

			// descriptor row placeholder (colspan 5) - only if there is real data in future
			// intentionally no fake/internal text
		}

		// Summary
		ensureSpace(12);
		y += 2;
		const sumW = contentW * 0.82; const sumX = m + (contentW - sumW) / 2;
		doc.setDrawColor(85); doc.setFillColor(253, 253, 253);
		doc.rect(sumX, y, sumW, 7, 'FD');
		doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(0);
		const place = report.place ? String(report.place) : '-';
		const prom = report.generalAverage == null ? '-' : Number(report.generalAverage).toFixed(2);
		doc.text(`PUESTO DEL ALUMNO: ${place}  -  PROMEDIO DEL ALUMNO: ${prom}  -  LLEGADAS TARDE: 0`, pageW / 2, y + 4.7, { align: 'center' });
		y += 10;

		// Observations
		ensureSpace(20);
		doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
		doc.text('OBSERVACIONES:', m, y);
		y += 1.5;
		doc.setDrawColor(119); doc.rect(m, y, contentW, 12);
		y += 14;
		doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8); doc.setTextColor(51);
		doc.text('', m + contentW, y, { align: 'right' }); // website/clave solo si existe en modelo
		doc.setTextColor(0);

		// Footer
		const fy = pageH - 24;
		doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2);
		doc.text('ESCALA DE DESEMPEÑO NACIONAL', m, fy);
		doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8);
		doc.text('BAJO: (1.0 a 2.9)', m, fy + 3.5);
		doc.text('BÁSICO: (3.0 a 3.9)', m, fy + 7);
		doc.text('ALTO: (4.0 a 4.5)', m, fy + 10.5);
		doc.text('SUPERIOR: (4.6 a 5.0)', m, fy + 14);

		doc.line(pageW / 2 - 22, fy + 11, pageW / 2 + 22, fy + 11);
		doc.text('Firma Rectoría', pageW / 2, fy + 14.5, { align: 'center' });

		doc.line(pageW - m - 50, fy + 11, pageW - m, fy + 11);
		doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2);
		doc.text('', pageW - m - 25, fy + 8.5, { align: 'center', maxWidth: 50 }); // director si existe
		doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8);
		doc.text('Director de Grado', pageW - m - 25, fy + 14.5, { align: 'center' });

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

		const areas = await this.getCourseAreas(dto.courseId, dto.year);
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
				message: 'Faltan snapshots de asignaturas para generar el informe oficial',
				code: 'MISSING_SUBJECT_SNAPSHOTS',
				missingSubjectSnapshots,
			});
		}

		const allStudents = await this.getStudentsForCourse(dto.courseId, dto.year);
		const students = dto.studentId ? allStudents.filter((s) => s.id === dto.studentId) : allStudents;
		if (students.length === 0) return { generated: 0, reports: [], missingSubjectSnapshots, autoCreatedSubjectSnapshots: [] };

		const autoCreatedSubjectSnapshots: any[] = [];
		// Si el coordinador/admin/director confirma, crear snapshots faltantes desde notas existentes
		for (const area of areas) {
			if (sheetByArea.has(area.id)) continue;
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
			for (const st of students) {
				const row = sheet?.students?.find((r) => r.student?.id === st.id);
				const reported = row?.reportedAverage;
				const val = reported != null ? Number(reported) : (current.has(st.id) ? current.get(st.id) : null);
				map.set(st.id, val == null || !Number.isFinite(Number(val)) ? null : Number(val));
			}
			areaAverages.set(area.id, map);
		}

		const baseDir = getUploadsDir();
		const generated: any[] = [];
		for (const student of students) {
			const areaRows = areas.map((area) => ({
				areaName: area.name,
				average: areaAverages.get(area.id)?.get(student.id) ?? null,
				teacherName: area.teacherName,
				fromSnapshot: sheetByArea.has(area.id),
				autoCreated: autoCreatedSubjectSnapshots.some((a) => a.areaId === area.id),
			}));
			const vals = areaRows.map((r) => r.average).filter((v): v is number => v != null && Number.isFinite(Number(v)));
			const generalAverage = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;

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
				studentName: `${student.name || ''} ${student.lastName || ''}`.trim() || `Estudiante ${student.id}`,
				studentDocument: (student as any).document || (student as any).documento || null,
				studentCode: (student as any).code || null,
				sede: (course.institute as any)?.sede || null,
				areas: areaRows,
				generalAverage,
				generatedAt: new Date(),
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

		await this.audit(internal ? 'OFFICIAL_AUTO_GENERATED' : 'OFFICIAL_GENERATED', user, {
			instituteId: course.institute.id,
			courseId: dto.courseId,
			periodId: dto.periodId,
			year: dto.year,
			targetId: `course:${dto.courseId}`,
			detail: `generated:${generated.length};missing:${missingSubjectSnapshots.length};autoCreated:${autoCreatedSubjectSnapshots.length}`,
		});

		return { generated: generated.length, reports: generated, missingSubjectSnapshots, autoCreatedSubjectSnapshots };
	}

	async listReports(courseId: number, periodId: number, year: number, user: User) {
		return this.getStatus(courseId, periodId, year, user);
	}

	async getReportFile(reportId: number, user: User) {
		const report = await this.reportRepo.findOne({
			where: { id: reportId },
			relations: ['course', 'course.institute', 'student', 'period'],
		});
		if (!report) throw new NotFoundException('Report not found');
		if (user.rol !== Role.Admin && user.institute?.id !== report.course.institute.id) {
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

	async assertCanEditGrades(context: { instituteId: number; courseId: number; periodId: number; year: number }, user: User) {
		const reports = await this.reportRepo.count({
			where: {
				course: { id: context.courseId },
				period: { id: context.periodId },
				year: context.year,
				status: PeriodOfficialReportStatus.Generated,
			},
		});
		if (reports === 0) return;
		if (this.canManageOfficial(user)) {
			return;
		}
		const unlock = await this.getActiveUnlock(user, context.instituteId, context.courseId, context.periodId, context.year);
		if (!unlock) {
			throw new ForbiddenException('Las notas están bloqueadas por informe oficial. Solicita autorización.');
		}
	}
}
