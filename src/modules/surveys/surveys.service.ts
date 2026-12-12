import {
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { SurveyTemplate } from './survey-template.entity';
import { SurveyResponse } from './survey-response.entity';
import { SurveySession } from './survey-session.entity';
import { FilesService } from '../files/files.service';
import { User } from '../users/user.entity';
import { Role } from '../auth/roles.decorator';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import {
	CreateSurveyTemplateDto,
	CreateSurveyResponseDto,
	CreateSurveySessionDto,
	QuerySurveyResponseDto,
	QuerySurveySessionDto,
	QuerySurveyTemplateDto,
	UpdateSurveySessionDto,
	UpdateSurveyTemplateDto,
} from './dto';

@Injectable()
export class SurveysService {
	constructor(
		@InjectRepository(SurveyTemplate)
		private readonly templateRepository: Repository<SurveyTemplate>,
		@InjectRepository(SurveyResponse)
		private readonly responseRepository: Repository<SurveyResponse>,
		@InjectRepository(SurveySession)
		private readonly sessionRepository: Repository<SurveySession>,
		private readonly filesService: FilesService,
	) {}

	private isStaffUser(user?: User): boolean {
		if (!user) return false;
		return (
			isGlobalAdmin(user) ||
			[Role.Director, Role.Coordinator, Role.Teacher].includes(user.rol as Role)
		);
	}

	private isSameInstitute(entityInstituteId?: number | null, user?: User): boolean {
		if (!entityInstituteId || !user?.institute?.id) return true;
		return Number(entityInstituteId) === Number(user.institute.id);
	}

	private canViewTemplate(template: SurveyTemplate, user?: User): boolean {
		if (!this.isStaffUser(user)) return false;
		if (isGlobalAdmin(user)) return true;
		if (!this.isSameInstitute(template.instituteId, user)) return false;

		const visibility = template.visibility || 'private';
		if (visibility === 'private') {
			// Legacy/seed templates without createdById remain visible to staff of the institute
			if (!template.createdById) return true;
			return Number(template.createdById) === Number(user.id);
		}
		return true;
	}

	private canEditTemplate(template: SurveyTemplate, user?: User): boolean {
		if (!this.canViewTemplate(template, user)) return false;
		if (isGlobalAdmin(user)) return true;
		if (template.createdById && Number(template.createdById) === Number(user.id)) {
			return true;
		}
		return template.allowCollaboratorsEdit === true;
	}

	private canDeleteTemplate(template: SurveyTemplate, user?: User): boolean {
		if (!this.canViewTemplate(template, user)) return false;
		if (isGlobalAdmin(user)) return true;
		return Boolean(
			template.createdById && Number(template.createdById) === Number(user.id),
		);
	}

	private withTemplatePermissions(template: SurveyTemplate, user?: User) {
		return {
			...template,
			canEdit: this.canEditTemplate(template, user),
			canDelete: this.canDeleteTemplate(template, user),
		};
	}

	// ─── Templates ─────────────────────────────────────────────────────

	async createTemplate(
		dto: CreateSurveyTemplateDto,
		user?: User,
	): Promise<SurveyTemplate> {
		if (!this.isStaffUser(user)) {
			throw new ForbiddenException('No tienes permiso para crear plantillas');
		}
		const existing = await this.templateRepository.findOne({
			where: { slug: dto.slug },
		});
		if (existing) {
			throw new ConflictException('A template with this slug already exists');
		}

		const template = this.templateRepository.create({
			name: dto.name,
			slug: dto.slug,
			questionsConfig: dto.questionsConfig,
			visibility: dto.visibility || 'private',
			allowCollaboratorsEdit: dto.allowCollaboratorsEdit ?? false,
			createdById: user?.id ?? null,
			createdByName:
				[user?.name, user?.lastName].filter(Boolean).join(' ').trim() || null,
			instituteId: user?.institute?.id ? Number(user.institute.id) : null,
		});
		const saved = await this.templateRepository.save(template);
		return this.withTemplatePermissions(saved, user) as any;
	}

	async findAllTemplates(
		query: QuerySurveyTemplateDto,
		user?: User,
	): Promise<SurveyTemplate[]> {
		const where: any = {};
		if (query.slug) where.slug = query.slug;
		if (query.active !== undefined) where.active = query.active;

		const rows = await this.templateRepository.find({
			where,
			order: { createdAt: 'DESC' },
		});

		return rows
			.filter((tpl) => this.canViewTemplate(tpl, user))
			.map((tpl) => this.withTemplatePermissions(tpl, user)) as any;
	}

	async findTemplateById(id: number, user?: User): Promise<SurveyTemplate> {
		const template = await this.templateRepository
			.findOneOrFail({ where: { id } })
			.catch(() => {
				throw new NotFoundException('Survey template not found');
			});
		if (user && !this.canViewTemplate(template, user)) {
			throw new ForbiddenException('No tienes permiso para ver esta plantilla');
		}
		return this.withTemplatePermissions(template, user) as any;
	}

	async updateTemplate(
		id: number,
		dto: UpdateSurveyTemplateDto,
		user?: User,
	): Promise<SurveyTemplate> {
		const template = await this.templateRepository
			.findOneOrFail({ where: { id } })
			.catch(() => {
				throw new NotFoundException('Survey template not found');
			});

		if (!this.canEditTemplate(template, user)) {
			throw new ForbiddenException(
				'No tienes permiso para modificar esta plantilla (solo lectura/impresión)',
			);
		}

		if (dto.slug !== undefined && dto.slug !== template.slug) {
			const existing = await this.templateRepository.findOne({
				where: { slug: dto.slug },
			});
			if (existing) {
				throw new ConflictException('A template with this slug already exists');
			}
		}

		const isOwnerOrAdmin =
			isGlobalAdmin(user) ||
			(template.createdById && Number(template.createdById) === Number(user?.id));

		if (dto.name !== undefined) template.name = dto.name;
		if (dto.slug !== undefined) template.slug = dto.slug;
		if (dto.questionsConfig !== undefined)
			template.questionsConfig = dto.questionsConfig;
		if (dto.active !== undefined) template.active = dto.active;

		// Only the owner or Admin/SuperAdmin may change visibility/collaboration settings
		if (isOwnerOrAdmin) {
			if (dto.visibility !== undefined) template.visibility = dto.visibility;
			if (dto.allowCollaboratorsEdit !== undefined) {
				template.allowCollaboratorsEdit = dto.allowCollaboratorsEdit;
			}
		}

		template.version += 1;

		const saved = await this.templateRepository.save(template);
		return this.withTemplatePermissions(saved, user) as any;
	}

	async removeTemplate(id: number, user?: User): Promise<SurveyTemplate> {
		const template = await this.templateRepository
			.findOneOrFail({ where: { id } })
			.catch(() => {
				throw new NotFoundException('Survey template not found');
			});
		if (!this.canDeleteTemplate(template, user)) {
			throw new ForbiddenException('No tienes permiso para archivar esta plantilla');
		}
		template.active = false;
		const saved = await this.templateRepository.save(template);
		return this.withTemplatePermissions(saved, user) as any;
	}

	// ─── Sessions ────────────────────────────────────────────────────────

	async createSession(
		dto: CreateSurveySessionDto,
		user?: User,
	): Promise<SurveySession> {
		const template = await this.templateRepository
			.findOneOrFail({ where: { id: dto.templateId } })
			.catch(() => {
				throw new NotFoundException('Survey template not found');
			});
		if (!this.canViewTemplate(template, user)) {
			throw new ForbiddenException('No tienes permiso para usar esta plantilla');
		}

		const session = this.sessionRepository.create({
			template,
			year: dto.year,
			label: dto.label,
			sessionDate: dto.sessionDate || new Date().toISOString().split('T')[0],
			createdById: user?.id ?? null,
			instituteId: user?.institute?.id ? Number(user.institute.id) : template.instituteId ?? null,
		});
		return this.sessionRepository.save(session);
	}

	async findAllSessions(
		query: QuerySurveySessionDto,
		user?: User,
	): Promise<SurveySession[]> {
		const where: any = {};
		if (query.templateId) where.template = { id: query.templateId };
		if (query.year) where.year = query.year;

		const rows = await this.sessionRepository.find({
			where,
			relations: ['template'],
			order: { createdAt: 'DESC' },
		});

		return rows.filter((session) => {
			if (!session.template) return isGlobalAdmin(user);
			return this.canViewTemplate(session.template, user);
		});
	}

	async findSessionById(id: number, user?: User): Promise<SurveySession> {
		const session = await this.sessionRepository
			.findOneOrFail({ where: { id }, relations: ['template'] })
			.catch(() => {
				throw new NotFoundException('Survey session not found');
			});
		if (user && session.template && !this.canViewTemplate(session.template, user)) {
			throw new ForbiddenException('No tienes permiso para ver esta sesión');
		}
		return session;
	}

	async updateSession(
		id: number,
		dto: UpdateSurveySessionDto,
		user?: User,
	): Promise<SurveySession> {
		const session = await this.findSessionById(id, user);
		if (dto.year !== undefined) session.year = dto.year;
		if (dto.label !== undefined) session.label = dto.label;
		if (dto.sessionDate !== undefined) session.sessionDate = dto.sessionDate;
		return this.sessionRepository.save(session);
	}

	// ─── Responses ──────────────────────────────────────────────────────

	async createResponse(
		dto: CreateSurveyResponseDto,
		user?: User,
	): Promise<SurveyResponse> {
		const template = await this.templateRepository
			.findOneOrFail({ where: { id: dto.templateId } })
			.catch(() => {
				throw new NotFoundException('Survey template not found');
			});
		if (!this.canViewTemplate(template, user)) {
			throw new ForbiddenException('No tienes permiso para registrar respuestas en esta plantilla');
		}

		let session: SurveySession | null = null;
		if (dto.sessionId) {
			session = await this.sessionRepository
				.findOneOrFail({ where: { id: dto.sessionId } })
				.catch(() => {
					throw new NotFoundException('Survey session not found');
				});
		}

		let imageUrl = dto.imageUrl || null;
		if (imageUrl && imageUrl.startsWith('data:image/')) {
			try {
				const scope = dto.sessionId || dto.templateId || 'general';
				const instId = (template as any)?.institute?.id || (template as any)?.instituteId || 1;
				const year = session?.createdAt
					? new Date(session.createdAt).getFullYear()
					: new Date().getFullYear();
				const saved = await this.filesService.saveSurveyScan(
					scope,
					imageUrl,
					dto.code,
					{ instituteId: instId, year },
				);
				imageUrl = saved.url;
			} catch (e) {
				console.error('Error saving survey scan image to disk:', e);
			}
		}

		const response = this.responseRepository.create({
			template,
			session,
			code: dto.code,
			answers: dto.answers,
			imageUrl,
			respondent: dto.respondent || null,
		});
		return this.responseRepository.save(response);
	}

	async findAllResponses(
		query: QuerySurveyResponseDto,
		user?: User,
	): Promise<SurveyResponse[]> {
		const where: any = {};
		if (query.templateId) where.template = { id: query.templateId };
		if (query.respondent) where.respondent = query.respondent;
		if (query.sessionId !== undefined && query.sessionId !== null) {
			where.session = query.sessionId === 0 ? IsNull() : { id: query.sessionId };
		}

		const rows = await this.responseRepository.find({
			where,
			relations: ['template', 'session'],
			order: { createdAt: 'DESC' },
		});

		return rows.filter((r) => {
			if (!r.template) return isGlobalAdmin(user);
			return this.canViewTemplate(r.template, user);
		});
	}

	async findResponseById(id: number, user?: User): Promise<SurveyResponse> {
		const response = await this.responseRepository
			.findOneOrFail({
				where: { id },
				relations: ['template', 'session'],
			})
			.catch(() => {
				throw new NotFoundException('Survey response not found');
			});
		if (user && response.template && !this.canViewTemplate(response.template, user)) {
			throw new ForbiddenException('No tienes permiso para ver esta respuesta');
		}
		return response;
	}

	async removeResponse(id: number, user?: User): Promise<void> {
		const response = await this.findResponseById(id, user);
		await this.responseRepository.remove(response);
	}
}
