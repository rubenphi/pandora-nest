import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { randomUUID } from 'crypto';
import { default as ShortUniqueId } from 'short-unique-id';

import { CreateInvitationDto } from './dto/create-invitation.dto';
import { UpdateInvitationDto } from './dto/update-invitation.dto';
import { QueryInvitationDto } from './dto/query-invitation.dto';
import { ConsumeInvitationDto } from './dto/consume-invitation.dto';
import { ValidateFixedOrderDto } from './dto/validate-fixed-order.dto';
import { User } from '../users/user.entity';
import { Institute } from '../institutes/institute.entity';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { Invitation } from './invitation.entity';
import { InvitationAudit } from './invitation-audit.entity';
import { FixedOrderGrant } from './fixed-order-grant.entity';
import {
	canGenerateScope,
	InvitationScope,
	isInvitationScope,
	validityHoursFor,
} from './invitation-scopes';

const AUDIT_ROLES = [Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator];

@Injectable()
export class InvitationsService {
	constructor(
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(Invitation)
		private readonly invitationRepository: Repository<Invitation>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(InvitationAudit)
		private readonly auditRepository: Repository<InvitationAudit>,
		@InjectRepository(FixedOrderGrant)
		private readonly grantRepository: Repository<FixedOrderGrant>,
		private readonly dataSource: DataSource,
		private readonly subscriptionsService: SubscriptionsService,
	) {}

	async create(createInvitationDto: CreateInvitationDto, user: User) {
		if (!isInvitationScope(createInvitationDto.scope)) {
			throw new BadRequestException('Alcance de autorización no válido');
		}
		const scope = createInvitationDto.scope as InvitationScope;
		if (!canGenerateScope(scope, user.rol)) {
			throw new ForbiddenException(
				'No tienes permiso para emitir este alcance de autorización',
			);
		}

		const userInstituteId = Number(user.institute?.id);
		const requestedInstituteId = Number(createInvitationDto.instituteId);
		if (
			requestedInstituteId > 0 &&
			(scope.includes('teacher') ||
				scope.includes('admin') ||
				scope.includes('coordinator') ||
				scope.includes('director'))
		) {
			await this.subscriptionsService.assertCanAddTeacher(requestedInstituteId, 1);
		}
		if (
			!isGlobalAdmin(user) &&
			(!Number.isFinite(userInstituteId) || userInstituteId !== requestedInstituteId)
		) {
			throw new ForbiddenException(
				'No puedes emitir códigos para otra institución',
			);
		}

		const institute = await this.instituteRepository
			.findOneOrFail({ where: { id: requestedInstituteId } })
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});

		const expiration = new Date(createInvitationDto.expirationDate);
		if (Number.isNaN(expiration.getTime()) || expiration.getTime() <= Date.now()) {
			throw new BadRequestException('La fecha de expiración debe ser futura');
		}

		const uid = new ShortUniqueId();
		let code = uid.randomUUID(6);
		for (let attempt = 0; attempt < 5; attempt++) {
			const exists = await this.invitationRepository.findOne({ where: { code } });
			if (!exists) break;
			code = uid.randomUUID(6);
		}

		const invitation = this.invitationRepository.create({
			code,
			valid: createInvitationDto.valid,
			institute,
			expirationDate: createInvitationDto.expirationDate,
			exist: createInvitationDto.exist,
			scope,
			createdBy: user,
			createdById: user.id,
			usedAt: null,
			targetId: createInvitationDto.targetId || null,
		});

		const saved = await this.invitationRepository.save(invitation);
		await this.audit({
			action: 'create',
			code: saved.code,
			scope: saved.scope,
			actor: user,
			ownerId: user.id,
			instituteId: requestedInstituteId,
			targetId: saved.targetId,
			result: 'ok',
		});
		return saved;
	}

	async findAll(query: QueryInvitationDto, user: User): Promise<Invitation[]> {
		if (
			(query.initialDate && !query.finalDate) ||
			(!query.initialDate && query.finalDate)
		) {
			throw new BadRequestException(
				'You must specify both initialDate and finalDate',
			);
		}

		const qb = this.invitationRepository
			.createQueryBuilder('invitation')
			.leftJoinAndSelect('invitation.institute', 'institute')
			.leftJoinAndSelect('invitation.createdBy', 'createdBy');

		if (!isGlobalAdmin(user)) {
			qb.andWhere('invitation.createdById = :ownerId', { ownerId: user.id });
		} else if (query.userId) {
			const target = await this.userRepository.findOne({
				where: { id: Number(query.userId) },
			});
			if (!target || isGlobalAdmin(target)) {
				throw new ForbiddenException(
					'Ese usuario no tiene códigos consultables',
				);
			}
			qb.andWhere('invitation.createdById = :ownerId', {
				ownerId: Number(query.userId),
			});
			await this.audit({
				action: 'consult',
				scope: query.scope || 'all',
				actor: user,
				ownerId: Number(query.userId),
				instituteId: query.instituteId,
				result: 'ok',
				detail: 'Admin consultando códigos ajenos',
			});
		}

		if (query.code) qb.andWhere('invitation.code = :code', { code: query.code });
		if (query.scope) {
			qb.andWhere('invitation.scope = :scope', { scope: query.scope });
		}
		if (query.valid !== undefined) {
			qb.andWhere('invitation.valid = :valid', { valid: query.valid });
		}
		if (query.exist !== undefined) {
			qb.andWhere('invitation.exist = :exist', { exist: query.exist });
		}
		if (query.instituteId) {
			qb.andWhere('institute.id = :instituteId', {
				instituteId: query.instituteId,
			});
		}
		if (query.initialDate && query.finalDate) {
			qb.andWhere('invitation.expirationDate BETWEEN :initialDate AND :finalDate', {
				initialDate: query.initialDate,
				finalDate: query.finalDate,
			});
		}

		qb.orderBy('invitation.createdAt', 'DESC');
		return qb.getMany();
	}

	async findOne(id: number, user: User) {
		const invitation = await this.invitationRepository
			.findOne({
				where: { id },
				relations: ['institute', 'createdBy'],
			})
			.catch(() => {
				throw new NotFoundException('Invitation not found');
			});
		if (!invitation) throw new NotFoundException('Invitation not found');
		this.assertCanManage(invitation, user);
		return invitation;
	}

	async update(
		id: number,
		updateInvitationDto: UpdateInvitationDto,
		user: User,
	) {
		const invitation = await this.findOne(id, user);
		if (updateInvitationDto.valid === true && !invitation.valid) {
			throw new BadRequestException(
				'Para reactivar un código usa el endpoint de reactivación',
			);
		}
		if (
			updateInvitationDto.scope &&
			!isInvitationScope(updateInvitationDto.scope)
		) {
			throw new BadRequestException('Alcance de autorización no válido');
		}

		if (updateInvitationDto.expirationDate !== undefined) {
			invitation.expirationDate = updateInvitationDto.expirationDate;
		}
		if (updateInvitationDto.valid !== undefined) {
			invitation.valid = updateInvitationDto.valid;
		}
		if (updateInvitationDto.exist !== undefined) {
			invitation.exist = updateInvitationDto.exist;
		}
		if (updateInvitationDto.scope !== undefined) {
			invitation.scope = updateInvitationDto.scope as InvitationScope;
		}
		if (updateInvitationDto.targetId !== undefined) {
			invitation.targetId = updateInvitationDto.targetId || null;
		}

		const saved = await this.invitationRepository.save(invitation);
		await this.audit({
			action: updateInvitationDto.valid === false ? 'deactivate' : 'update',
			code: saved.code,
			scope: saved.scope,
			actor: user,
			ownerId: saved.createdById,
			instituteId: saved.institute?.id,
			targetId: saved.targetId,
			result: 'ok',
		});
		return saved;
	}

	async reactivate(id: number, user: User) {
		const invitation = await this.findOne(id, user);
		invitation.valid = true;
		invitation.exist = true;
		invitation.usedAt = null;
		invitation.expirationDate = new Date(
			Date.now() + validityHoursFor(invitation.scope) * 60 * 60 * 1000,
		).toISOString();

		const saved = await this.invitationRepository.save(invitation);
		await this.audit({
			action: 'reactivate',
			code: saved.code,
			scope: saved.scope,
			actor: user,
			ownerId: saved.createdById,
			instituteId: saved.institute?.id,
			targetId: saved.targetId,
			result: 'ok',
			detail:
				isGlobalAdmin(user) && saved.createdById !== user.id
					? 'Admin reactivando código ajeno'
					: null,
		});
		return saved;
	}

	async remove(id: number, user: User) {
		const invitation = await this.findOne(id, user);
		await this.invitationRepository.remove(invitation);
		await this.audit({
			action: 'delete',
			code: invitation.code,
			scope: invitation.scope,
			actor: user,
			ownerId: invitation.createdById,
			instituteId: invitation.institute?.id,
			targetId: invitation.targetId,
			result: 'ok',
			detail:
				isGlobalAdmin(user) && invitation.createdById !== user.id
					? 'Admin eliminando código ajeno'
					: null,
		});
		return { deleted: true };
	}

	/** Validación sin consumo: solo para feedback inmediato en el frontend. */
	async checkCode(dto: ConsumeInvitationDto, user?: User) {
		const { valid, invitation } = await this.validateCode(dto);
		return {
			valid,
			scope: invitation?.scope ?? dto.scope,
			expiresAt: invitation?.expirationDate ?? null,
			instituteId: invitation?.institute?.id ?? null,
			targetId: invitation?.targetId ?? null,
		};
	}

	/**
	 * Consumo centralizado y atómico. Una consulta simple nunca consume;
	 * aquí se marca `valid=false` y `usedAt` en la misma transacción.
	 * Si se recibe un `EntityManager`, se participa en la transacción del
	 * servicio llamador para que operación y consumo sean atómicos.
	 */
	async consumeCode(dto: ConsumeInvitationDto, user?: User, manager?: EntityManager) {
		const run = async (em: EntityManager) => {
			const repository = em.getRepository(Invitation);
			const { valid, invitation } = await this.validateCode(dto, repository);
			if (!valid || !invitation) {
				return {
					valid: false,
					scope: dto.scope,
					expiresAt: null,
					instituteId: null,
					targetId: dto.targetId ?? null,
					usedAt: null as Date | null,
				};
			}

			const usedAt = new Date();
			invitation.valid = false;
			invitation.usedAt = usedAt;
			await repository.save(invitation);
			return {
				valid: true,
				scope: invitation.scope,
				expiresAt: invitation.expirationDate,
				instituteId: invitation.institute?.id ?? null,
				targetId: invitation.targetId,
				usedAt,
			};
		};

		const outcome = manager ? await run(manager) : await this.dataSource.transaction(run);
		const em = manager ?? this.dataSource.manager;

		await this.audit({
			action: 'consume',
			code: dto.code,
			scope: dto.scope,
			actor: user,
			instituteId: outcome.instituteId,
			targetId: dto.targetId,
			result: outcome.valid ? 'ok' : 'rejected',
		});

		if (!outcome.valid) {
			const { usedAt, ...publicOutcome } = outcome;
			return publicOutcome;
		}

		if (dto.scope === InvitationScope.FixedOptionOrder) {
			if (!user?.id) {
				throw new BadRequestException(
					'El orden fijo requiere un usuario autenticado',
				);
			}
			const grantRepository = em.getRepository(FixedOrderGrant);
			const grant = grantRepository.create({
				grantId: randomUUID(),
				userId: user.id,
				quizId: String(dto.targetId || ''),
				expiresAt: new Date(
					Date.now() + validityHoursFor(InvitationScope.FixedOptionOrder) * 3600000,
				),
			});
			const saved = await grantRepository.save(grant);
			const { usedAt, ...publicOutcome } = outcome;
			return { ...publicOutcome, grantId: saved.grantId };
		}

		const { usedAt, ...publicOutcome } = outcome;
		return publicOutcome;
	}

	/** Los servicios backend usan esta variante para fallar con 400. */
	async consumeOrFail(
		dto: ConsumeInvitationDto,
		user?: User,
		manager?: EntityManager,
	) {
		const result = await this.consumeCode(dto, user, manager);
		if (!result.valid) {
			throw new BadRequestException(
				'El código de autorización no es válido, ha expirado o ya fue usado',
			);
		}
		return result;
	}

	async validateFixedOrder(dto: ValidateFixedOrderDto, user: User) {
		const grant = await this.grantRepository.findOne({
			where: { grantId: dto.grantId, quizId: String(dto.quizId) },
		});
		const valid = Boolean(
			grant &&
				grant.userId === user.id &&
				grant.expiresAt &&
				new Date(grant.expiresAt).getTime() > Date.now(),
		);
		return { valid };
	}

	async getAssignableUsers() {
		const users = await this.userRepository.find({
			where: {
				rol: In([Role.Director, Role.Coordinator, Role.Teacher]),
			},
		});
		return users.map((user) => ({
			id: user.id,
			name: user.name,
			lastName: user.lastName,
			rol: user.rol,
		}));
	}

	async findAudit(user: User) {
		if (!AUDIT_ROLES.includes(user.rol as Role)) {
			throw new ForbiddenException('No puedes consultar la bitácora');
		}
		return this.auditRepository.find({
			order: { createdAt: 'DESC' },
			take: 200,
		});
	}

	private async validateCode(
		dto: ConsumeInvitationDto,
		repository: Repository<Invitation> = this.invitationRepository,
	) {
		const code = String(dto.code || '').trim();
		if (!code) return { valid: false, invitation: null };

		const invitation = await repository.findOne({
			where: { code, scope: dto.scope as InvitationScope },
			relations: ['institute'],
		});
		if (!invitation || !invitation.exist || !invitation.valid || invitation.usedAt) {
			return { valid: false, invitation: null };
		}

		const expiration = new Date(invitation.expirationDate).getTime();
		if (Number.isNaN(expiration) || expiration <= Date.now()) {
			return { valid: false, invitation: null };
		}

		if (
			dto.instituteId &&
			invitation.institute?.id &&
			Number(invitation.institute.id) !== Number(dto.instituteId)
		) {
			return { valid: false, invitation: null };
		}

		if (
			dto.targetId &&
			invitation.targetId &&
			String(invitation.targetId) !== String(dto.targetId)
		) {
			return { valid: false, invitation: null };
		}

		return { valid: true, invitation };
	}

	private assertCanManage(invitation: Invitation, user: User) {
		if (
			!isGlobalAdmin(user) &&
			Number(invitation.createdById) !== Number(user.id)
		) {
			throw new ForbiddenException(
				'Solo el creador o un administrador puede gestionar este código',
			);
		}
	}

	private async audit(data: {
		action: string;
		code?: string;
		scope: string;
		actor?: User;
		ownerId?: number;
		instituteId?: number;
		targetId?: string;
		result: string;
		detail?: string | null;
	}) {
		try {
			const entry = this.auditRepository.create({
				action: data.action,
				code: data.code ?? null,
				scope: data.scope,
				actorId: data.actor?.id ?? null,
				actorRole: data.actor?.rol ?? null,
				ownerId: data.ownerId ?? null,
				instituteId: data.instituteId ?? null,
				targetId: data.targetId ?? null,
				result: data.result,
				detail: data.detail ?? null,
			});
			await this.auditRepository.save(entry);
		} catch (error) {
			// La auditoría nunca debe impedir la operación principal.
			console.error('No se pudo registrar la auditoría de invitación:', error);
		}
	}
}
