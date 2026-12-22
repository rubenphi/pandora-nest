import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, createSign } from 'crypto';
import { In, Repository } from 'typeorm';
import { Course } from '../courses/course.entity';
import { Institute } from '../institutes/institute.entity';
import { SyncFileManifest } from '../sync/entities/sync-file-manifest.entity';
import { User } from '../users/user.entity';
import {
	BillingProvider,
	InstituteSubscription,
	SubscriptionStatus,
} from './entities/institute-subscription.entity';
import {
	PaymentBillingCycle,
	PaymentTransaction,
	PaymentTransactionStatus,
} from './entities/payment-transaction.entity';
import { PromoCodeRedemption } from './entities/promo-code-redemption.entity';
import { PromoCode } from './entities/promo-code.entity';
import { PLAN_CATALOG, PlanDefinition, TEACHER_ROLES } from './plan-catalog';

export interface SubscriptionEntitlements {
	instituteId: number;
	planCode: string;
	planName: string;
	status: SubscriptionStatus;
	billingProvider: BillingProvider;
	ownerEmail: string | null;
	currentPeriodStart: Date | null;
	currentPeriodEnd: Date | null;
	graceUntil: Date | null;
	allowCloudSync: boolean;
	allowCloudDbSync: boolean;
	allowCloudFileSync: boolean;
	allowLanServer: boolean;
	maxTeachers: number | null;
	activeTeachersCount: number;
	maxStorageBytes: number;
	usedStorageBytes: number;
	remainingStorageBytes: number;
	usagePercent: number;
	isOverQuota: boolean;
	isReadOnlyCloud: boolean;
	isLocalReadOnly: boolean;
	maxAiCredits: number;
	usedAiCredits: number;
	remainingAiCredits: number;
	aiCreditsResetAt: Date | null;
	aiCreditsIsOneTime: boolean;
}

@Injectable()
export class SubscriptionsService {
	private readonly logger = new Logger(SubscriptionsService.name);

	constructor(
		@InjectRepository(InstituteSubscription)
		private readonly subRepo: Repository<InstituteSubscription>,
		@InjectRepository(PromoCode)
		private readonly promoRepo: Repository<PromoCode>,
		@InjectRepository(PromoCodeRedemption)
		private readonly redemptionRepo: Repository<PromoCodeRedemption>,
		@InjectRepository(PaymentTransaction)
		private readonly paymentRepo: Repository<PaymentTransaction>,
		@InjectRepository(Institute)
		private readonly instituteRepo: Repository<Institute>,
		@InjectRepository(SyncFileManifest)
		private readonly manifestRepo: Repository<SyncFileManifest>,
		@InjectRepository(User)
		private readonly userRepo: Repository<User>,
	) {}

	getCatalog(): PlanDefinition[] {
		return Object.values(PLAN_CATALOG);
	}

	async getOrCreateSubscription(
		instituteId: number,
		ownerEmail?: string | null,
	): Promise<InstituteSubscription> {
		let sub = await this.subRepo.findOne({ where: { instituteId } });
		if (!sub) {
			const now = new Date();
			const trialEnd = new Date(now);
			trialEnd.setMonth(trialEnd.getMonth() + 6);
			sub = this.subRepo.create({
				instituteId,
				planCode: 'FREE_TRIAL',
				status: 'trial',
				billingProvider: 'none',
				ownerEmail: ownerEmail || null,
				currentPeriodStart: now,
				currentPeriodEnd: trialEnd,
				graceUntil: null,
				extraStorageBytes: 0,
			});
			sub = await this.subRepo.save(sub);
		} else if (ownerEmail && !sub.ownerEmail) {
			sub.ownerEmail = ownerEmail;
			sub = await this.subRepo.save(sub);
		}
		return sub;
	}

	private computeEffectiveStatus(sub: InstituteSubscription): SubscriptionStatus {
		if (sub.status === 'cancelled') return 'cancelled';
		const now = new Date();
		if (sub.currentPeriodEnd && now > new Date(sub.currentPeriodEnd)) {
			if (sub.graceUntil && now <= new Date(sub.graceUntil)) {
				return 'grace_period';
			}
			return 'expired';
		}
		return sub.status;
	}

	async getUsedStorageBytes(instituteId: number): Promise<number> {
		const raw = await this.manifestRepo
			.createQueryBuilder('m')
			.select('COALESCE(SUM(m.size), 0)', 'total')
			.where('m.instituteId = :instituteId', { instituteId })
			.getRawOne();
		return Number(raw?.total || 0);
	}

	async getActiveTeachersCount(instituteId: number): Promise<number> {
		return this.userRepo.count({
			where: {
				institute: { id: instituteId },
				rol: In(TEACHER_ROLES),
				exist: true,
			},
		});
	}

	async getEntitlements(instituteId: number): Promise<SubscriptionEntitlements> {
		const sub = await this.getOrCreateSubscription(instituteId);
		const plan = PLAN_CATALOG[sub.planCode] || PLAN_CATALOG.FREE_TRIAL;
		const effectiveStatus = this.computeEffectiveStatus(sub);

		const maxTeachers =
			sub.maxTeachersOverride !== null && sub.maxTeachersOverride !== undefined
				? Number(sub.maxTeachersOverride)
				: plan.maxTeachers;

		const baseStorage =
			sub.maxStorageBytesOverride !== null && sub.maxStorageBytesOverride !== undefined
				? Number(sub.maxStorageBytesOverride)
				: plan.maxStorageBytes;

		const maxStorageBytes = baseStorage + Number(sub.extraStorageBytes || 0);
		const usedStorageBytes = await this.getUsedStorageBytes(instituteId);
		const remainingStorageBytes = Math.max(0, maxStorageBytes - usedStorageBytes);
		const usagePercent =
			maxStorageBytes > 0
				? Math.min(100, Math.round((usedStorageBytes / maxStorageBytes) * 1000) / 10)
				: 0;
		const isOverQuota = maxStorageBytes > 0 && usedStorageBytes > maxStorageBytes;

		const isExpiredOrCancelled =
			effectiveStatus === 'expired' || effectiveStatus === 'cancelled';

		const isReadOnlyCloud = plan.allowCloudSync && isExpiredOrCancelled;
		const isLocalReadOnly = !plan.allowCloudSync && isExpiredOrCancelled;

		const activeTeachersCount = await this.getActiveTeachersCount(instituteId);

		const allowCloudDbSync = plan.allowCloudDbSync ?? plan.allowCloudSync;
		const allowCloudFileSync =
			plan.allowCloudFileSync ?? (plan.allowCloudSync && plan.maxStorageBytes > 0);

		const maxAiCredits =
			sub.aiCreditsOverride !== null && sub.aiCreditsOverride !== undefined
				? Number(sub.aiCreditsOverride)
				: Number(plan.maxAiCreditsPerMonth || 0);

		const aiCreditsIsOneTime = Boolean(plan.aiCreditsIsOneTime);
		const now = new Date();
		let usedAiCredits = Number(sub.aiCreditsUsed || 0);
		let resetAt = sub.aiCreditsResetAt ? new Date(sub.aiCreditsResetAt) : null;
		if (aiCreditsIsOneTime) {
			resetAt = null;
			if (sub.aiCreditsResetAt !== null) {
				sub.aiCreditsResetAt = null;
				await this.subRepo.save(sub);
			}
		} else if (!resetAt || now >= resetAt) {
			usedAiCredits = 0;
			resetAt = new Date(now.getFullYear(), now.getMonth() + 1, 1);
			sub.aiCreditsUsed = 0;
			sub.aiCreditsResetAt = resetAt;
			await this.subRepo.save(sub);
		}
		const remainingAiCredits = isExpiredOrCancelled
			? 0
			: Math.max(0, maxAiCredits - usedAiCredits);

		return {
			instituteId,
			planCode: plan.code,
			planName: plan.name,
			status: effectiveStatus,
			billingProvider: sub.billingProvider,
			ownerEmail: sub.ownerEmail,
			currentPeriodStart: sub.currentPeriodStart,
			currentPeriodEnd: sub.currentPeriodEnd,
			graceUntil: sub.graceUntil,
			allowCloudSync: allowCloudDbSync,
			allowCloudDbSync,
			allowCloudFileSync,
			allowLanServer: plan.allowLanServer,
			maxTeachers,
			activeTeachersCount,
			maxStorageBytes,
			usedStorageBytes,
			remainingStorageBytes,
			usagePercent,
			isOverQuota,
			isReadOnlyCloud,
			isLocalReadOnly,
			maxAiCredits,
			usedAiCredits,
			remainingAiCredits,
			aiCreditsResetAt: resetAt,
			aiCreditsIsOneTime,
		};
	}

	async assertCanAddTeacher(instituteId: number, countToAdd = 1): Promise<void> {
		const entitlements = await this.getEntitlements(instituteId);
		if (
			entitlements.maxTeachers !== null &&
			entitlements.activeTeachersCount + countToAdd > entitlements.maxTeachers
		) {
			throw new ForbiddenException({
				code: 'TEACHER_LIMIT_REACHED',
				message: `Tu plan actual (${entitlements.planName}) permite máximo ${entitlements.maxTeachers} docente(s)/administrativo(s). Actualiza a Institución LAN o Colegio Nube para agregar más.`,
				planCode: entitlements.planCode,
				maxTeachers: entitlements.maxTeachers,
				activeTeachersCount: entitlements.activeTeachersCount,
			});
		}
	}

	async assertCloudSyncAllowed(
		instituteId: number,
		mode: 'push' | 'pull' | 'upload_files',
	): Promise<SubscriptionEntitlements> {
		const entitlements = await this.getEntitlements(instituteId);
		if (!entitlements.allowCloudDbSync) {
			throw new ForbiddenException({
				code: 'PLAN_CLOUD_SYNC_DISABLED',
				message: `Tu plan actual (${entitlements.planName}) no incluye sincronización en la nube. Actualiza a Docente Nube o Colegio Nube.`,
				planCode: entitlements.planCode,
			});
		}
		if (mode === 'upload_files' && !entitlements.allowCloudFileSync) {
			throw new ForbiddenException({
				code: 'PLAN_CLOUD_FILES_DISABLED',
				message: `Tu plan actual (${entitlements.planName}) permite sincronizar datos de BD, pero no subir archivos a la nube. Actualiza a un plan Nube para respaldar archivos.`,
				planCode: entitlements.planCode,
			});
		}
		if (entitlements.isReadOnlyCloud && (mode === 'push' || mode === 'upload_files')) {
			throw new ForbiddenException({
				code: 'SUBSCRIPTION_EXPIRED_READ_ONLY',
				message:
					'Tu suscripción nube ha vencido y pasó a modo solo lectura. Puedes descargar respaldos (pull), pero debes renovar para subir cambios o archivos.',
				planCode: entitlements.planCode,
				status: entitlements.status,
			});
		}
		return entitlements;
	}

	async assertLanServerAllowed(instituteId: number): Promise<void> {
		const entitlements = await this.getEntitlements(instituteId);
		if (!entitlements.allowLanServer) {
			throw new ForbiddenException({
				code: 'PLAN_LAN_SERVER_DISABLED',
				message: `Tu plan actual (${entitlements.planName}) no permite activar el modo Servidor LAN. Actualiza a Institución LAN o Colegio Nube.`,
				planCode: entitlements.planCode,
			});
		}
	}

	async assertStorageQuotaForFile(
		instituteId: number,
		fileSizeBytes: number,
	): Promise<void> {
		const entitlements = await this.getEntitlements(instituteId);
		if (
			entitlements.maxStorageBytes > 0 &&
			entitlements.usedStorageBytes + fileSizeBytes > entitlements.maxStorageBytes
		) {
			throw new ForbiddenException({
				code: 'CLOUD_STORAGE_QUOTA_EXCEEDED',
				message:
					'Has alcanzado tu cuota de almacenamiento en la nube. Libera años antiguos o adquiere un Add-on +20 GB.',
				usedStorageBytes: entitlements.usedStorageBytes,
				maxStorageBytes: entitlements.maxStorageBytes,
				fileSizeBytes,
			});
		}
	}

	async assertAiCreditsAvailable(
		instituteId: number,
		cost = 1,
	): Promise<SubscriptionEntitlements> {
		const entitlements = await this.getEntitlements(instituteId);
		if (entitlements.status === 'expired' || entitlements.status === 'cancelled') {
			throw new ForbiddenException({
				code: 'SUBSCRIPTION_EXPIRED_AI_DISABLED',
				message:
					'Tu suscripción ha vencido. Renueva tu plan para usar el asistente de IA.',
				entitlements,
			});
		}
		if (entitlements.remainingAiCredits < cost) {
			throw new ForbiddenException({
				code: 'AI_CREDITS_EXHAUSTED',
				message:
					entitlements.maxAiCredits <= 0
						? `Tu plan actual (${entitlements.planName}) no incluye llamados de IA. Actualiza a un plan con IA.`
						: entitlements.aiCreditsIsOneTime
							? `Has agotado los llamados de IA de tu prueba gratuita (${entitlements.usedAiCredits}/${entitlements.maxAiCredits}).`
							: `Has agotado tus llamados de IA de este mes (${entitlements.usedAiCredits}/${entitlements.maxAiCredits}).`,
				entitlements,
			});
		}
		return entitlements;
	}

	async consumeAiCredits(
		instituteId: number,
		cost = 1,
	): Promise<SubscriptionEntitlements> {
		const sub = await this.getOrCreateSubscription(instituteId);
		sub.aiCreditsUsed = Number(sub.aiCreditsUsed || 0) + Math.max(1, cost);
		await this.subRepo.save(sub);
		return this.getEntitlements(instituteId);
	}

	async countInstitutesByOwnerEmail(ownerEmail: string): Promise<number> {
		if (!ownerEmail) return 0;
		return this.subRepo.count({ where: { ownerEmail: ownerEmail.toLowerCase().trim() } });
	}

	/**
	 * Al bajar a un plan con menor límite de docentes (ej. uso personal = 1),
	 * desactiva (exist = false) las cuentas docentes excedentes conservando
	 * al usuario titular y todos los registros académicos históricos.
	 */
	private async deactivateExcessTeachers(
		instituteId: number,
		maxTeachers: number | null,
		keepUserId?: number | null,
	): Promise<number> {
		if (maxTeachers === null || maxTeachers < 1) {
			return 0;
		}
		const activeTeachers = await this.userRepo.find({
			where: {
				institute: { id: instituteId },
				rol: In(TEACHER_ROLES),
				exist: true,
			},
			order: { id: 'ASC' },
		});
		if (activeTeachers.length <= maxTeachers) {
			return 0;
		}

		const prioritized = [...activeTeachers].sort((a, b) => {
			if (keepUserId && a.id === Number(keepUserId)) return -1;
			if (keepUserId && b.id === Number(keepUserId)) return 1;
			const aIsAdmin = a.rol === 'admin' || a.rol === 'superadmin';
			const bIsAdmin = b.rol === 'admin' || b.rol === 'superadmin';
			if (aIsAdmin !== bIsAdmin) return aIsAdmin ? -1 : 1;
			return a.id - b.id;
		});

		const idsToDeactivate = prioritized.slice(maxTeachers).map((u) => u.id);
		if (idsToDeactivate.length === 0) {
			return 0;
		}

		await this.userRepo.update(idsToDeactivate, { exist: false });
		return idsToDeactivate.length;
	}

	private async applyPlanToSubscription(
		instituteId: number,
		options: {
			planCode: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			periodMonths?: number;
			extraStorageGb?: number;
			ownerEmail?: string;
			keepUserId?: number;
			extendIfSamePlan?: boolean;
			playStorePurchaseToken?: string;
		},
	): Promise<SubscriptionEntitlements> {
		const plan = PLAN_CATALOG[options.planCode];
		if (!plan) {
			throw new NotFoundException(`Plan ${options.planCode} no encontrado en el catálogo.`);
		}

		const sub = await this.getOrCreateSubscription(instituteId, options.ownerEmail);
		if (options.billingProvider) {
			sub.billingProvider = options.billingProvider;
		}
		if (options.playStorePurchaseToken) {
			sub.playStorePurchaseToken = options.playStorePurchaseToken;
		}
		if (options.ownerEmail) {
			sub.ownerEmail = options.ownerEmail.toLowerCase().trim();
		}

		if (plan.isAddon) {
			sub.extraStorageBytes =
				Number(sub.extraStorageBytes || 0) + Number(plan.maxStorageBytes || 0);
			await this.subRepo.save(sub);
			return this.getEntitlements(instituteId);
		}

		const now = new Date();
		const months = Math.max(1, Number(options.periodMonths ?? 1));
		const canExtend =
			options.extendIfSamePlan &&
			sub.planCode === plan.code &&
			sub.status === 'active' &&
			sub.currentPeriodEnd &&
			new Date(sub.currentPeriodEnd) > now;

		const baseStart = canExtend ? new Date(sub.currentPeriodEnd!) : now;
		const end = new Date(baseStart);
		end.setMonth(end.getMonth() + months);
		const grace = new Date(end);
		grace.setDate(grace.getDate() + 7);

		sub.planCode = plan.code;
		sub.status = options.status || (plan.code === 'FREE_TRIAL' ? 'trial' : 'active');
		if (!canExtend || !sub.currentPeriodStart) {
			sub.currentPeriodStart = now;
		}
		sub.currentPeriodEnd = end;
		sub.graceUntil = plan.allowCloudSync ? grace : null;
		if (options.extraStorageGb !== undefined) {
			sub.extraStorageBytes = Math.max(0, options.extraStorageGb) * 1024 * 1024 * 1024;
		}

		await this.subRepo.save(sub);
		const effectiveMaxTeachers =
			sub.maxTeachersOverride !== null && sub.maxTeachersOverride !== undefined
				? Number(sub.maxTeachersOverride)
				: plan.maxTeachers;
		await this.deactivateExcessTeachers(
			instituteId,
			effectiveMaxTeachers,
			options.keepUserId,
		);
		return this.getEntitlements(instituteId);
	}

	async updatePlan(
		instituteId: number,
		dto: {
			planCode: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			periodMonths?: number;
			extraStorageGb?: number;
			ownerEmail?: string;
			keepUserId?: number;
		},
	): Promise<SubscriptionEntitlements> {
		const plan = PLAN_CATALOG[dto.planCode];
		if (!plan || plan.isAddon) {
			throw new NotFoundException(`Plan ${dto.planCode} no encontrado en el catálogo.`);
		}
		return this.applyPlanToSubscription(instituteId, {
			...dto,
			billingProvider: dto.billingProvider || 'manual',
		});
	}

	// =========================================================================
	// CÓDIGOS PROMOCIONALES Y BETA TESTERS
	// =========================================================================

	private async ensureDefaultBetaPromoCode(): Promise<void> {
		const defaultCode = (process.env.BETA_PROMO_CODE || 'TEKEBETA2026')
			.trim()
			.toUpperCase();
		const existing = await this.promoRepo.findOne({ where: { code: defaultCode } });
		if (!existing) {
			await this.promoRepo.save(
				this.promoRepo.create({
					code: defaultCode,
					planCode: 'BETA_TESTER_1Y',
					durationMonths: 12,
					maxUses: null,
					usedCount: 0,
					expiresAt: null,
					isActive: true,
					description: 'Programa Beta Tester (1 año gratis con 3 GB nube)',
					createdByUserId: null,
				}),
			);
		}
	}

	async listPromoCodes(): Promise<PromoCode[]> {
		await this.ensureDefaultBetaPromoCode();
		return this.promoRepo.find({ order: { id: 'DESC' } });
	}

	async createPromoCode(
		dto: {
			code: string;
			planCode: string;
			durationMonths: number;
			maxUses?: number | null;
			expiresAt?: string | Date | null;
			description?: string | null;
		},
		createdByUserId?: number,
	): Promise<PromoCode> {
		const normalizedCode = String(dto.code || '').trim().toUpperCase();
		if (!normalizedCode || normalizedCode.length < 4) {
			throw new BadRequestException('El código debe tener al menos 4 caracteres.');
		}
		const plan = PLAN_CATALOG[dto.planCode];
		if (!plan || plan.isAddon) {
			throw new NotFoundException(`Plan ${dto.planCode} no válido para código promocional.`);
		}
		const months = Number(dto.durationMonths || 0);
		if (!Number.isFinite(months) || months < 1 || months > 60) {
			throw new BadRequestException('La duración debe estar entre 1 y 60 meses.');
		}
		const dup = await this.promoRepo.findOne({ where: { code: normalizedCode } });
		if (dup) {
			throw new BadRequestException(`El código "${normalizedCode}" ya existe.`);
		}

		const entity = this.promoRepo.create({
			code: normalizedCode,
			planCode: plan.code,
			durationMonths: Math.floor(months),
			maxUses: dto.maxUses !== undefined && dto.maxUses !== null ? Number(dto.maxUses) : null,
			usedCount: 0,
			expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
			isActive: true,
			description: dto.description || null,
			createdByUserId: createdByUserId ?? null,
		});
		return this.promoRepo.save(entity);
	}

	async updatePromoCode(
		id: number,
		dto: {
			isActive?: boolean;
			maxUses?: number | null;
			expiresAt?: string | Date | null;
			description?: string | null;
			durationMonths?: number;
		},
	): Promise<PromoCode> {
		const promo = await this.promoRepo.findOne({ where: { id } });
		if (!promo) {
			throw new NotFoundException(`Código promocional #${id} no encontrado.`);
		}
		if (dto.isActive !== undefined) promo.isActive = Boolean(dto.isActive);
		if (dto.maxUses !== undefined) {
			promo.maxUses = dto.maxUses !== null ? Number(dto.maxUses) : null;
		}
		if (dto.expiresAt !== undefined) {
			promo.expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
		}
		if (dto.description !== undefined) promo.description = dto.description;
		if (dto.durationMonths !== undefined) {
			const m = Number(dto.durationMonths);
			if (m >= 1 && m <= 60) promo.durationMonths = Math.floor(m);
		}
		return this.promoRepo.save(promo);
	}

	async redeemPromoCode(
		instituteId: number,
		code: string,
		options?: { userId?: number; ownerEmail?: string },
	): Promise<{
		entitlements: SubscriptionEntitlements;
		redemption: {
			code: string;
			planCode: string;
			planName: string;
			durationMonths: number;
		};
	}> {
		await this.ensureDefaultBetaPromoCode();
		const normalized = String(code || '').trim().toUpperCase();
		if (!normalized) {
			throw new BadRequestException({
				code: 'INVALID_PROMO_CODE',
				message: 'Debes ingresar un código promocional.',
			});
		}

		const promo = await this.promoRepo.findOne({ where: { code: normalized } });
		if (!promo || !promo.isActive) {
			throw new ForbiddenException({
				code: 'INVALID_PROMO_CODE',
				message: 'El código promocional no existe o está desactivado.',
			});
		}

		const now = new Date();
		if (promo.expiresAt && now > new Date(promo.expiresAt)) {
			throw new ForbiddenException({
				code: 'PROMO_CODE_EXPIRED',
				message: 'Este código promocional ya expiró.',
			});
		}

		if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
			throw new ForbiddenException({
				code: 'PROMO_CODE_EXHAUSTED',
				message: 'Este código promocional alcanzó su límite máximo de usos.',
			});
		}

		const alreadyRedeemed = await this.redemptionRepo.findOne({
			where: { promoCodeId: promo.id, instituteId },
		});
		if (alreadyRedeemed) {
			throw new BadRequestException({
				code: 'PROMO_ALREADY_REDEEMED',
				message: 'Tu institución ya canjeó este código promocional anteriormente.',
			});
		}

		const plan = PLAN_CATALOG[promo.planCode];
		if (!plan) {
			throw new NotFoundException(`Plan ${promo.planCode} no encontrado en el catálogo.`);
		}

		const entitlements = await this.applyPlanToSubscription(instituteId, {
			planCode: promo.planCode,
			status: 'active',
			billingProvider: 'manual',
			periodMonths: promo.durationMonths,
			ownerEmail: options?.ownerEmail,
			keepUserId: options?.userId,
			extendIfSamePlan: true,
		});

		promo.usedCount += 1;
		await this.promoRepo.save(promo);
		await this.redemptionRepo.save(
			this.redemptionRepo.create({
				promoCodeId: promo.id,
				instituteId,
				redeemedByUserId: options?.userId ?? null,
				redeemedByEmail: options?.ownerEmail?.toLowerCase().trim() || null,
				planCode: promo.planCode,
				durationMonths: promo.durationMonths,
			}),
		);

		return {
			entitlements,
			redemption: {
				code: promo.code,
				planCode: promo.planCode,
				planName: plan.name,
				durationMonths: promo.durationMonths,
			},
		};
	}

	async redeemBetaCode(
		instituteId: number,
		code: string,
		ownerEmail?: string,
		userId?: number,
	): Promise<SubscriptionEntitlements> {
		const res = await this.redeemPromoCode(instituteId, code, { ownerEmail, userId });
		return res.entitlements;
	}

	// =========================================================================
	// PASARELA WEB WOMPI (PSE, NEQUI, BANCOLOMBIA, DAVIPLATA, TARJETAS)
	// =========================================================================

	private getWompiApiBase(): string {
		const env = (process.env.WOMPI_ENV || '').toLowerCase();
		const pub = process.env.WOMPI_PUBLIC_KEY || '';
		const isSandbox = env === 'sandbox' || pub.startsWith('pub_test_');
		return isSandbox
			? 'https://sandbox.wompi.co/v1'
			: 'https://production.wompi.co/v1';
	}

	async createWompiCheckout(
		instituteId: number,
		dto: {
			planCode: string;
			billingCycle?: PaymentBillingCycle;
			ownerEmail?: string;
			userId?: number;
			redirectUrl?: string;
		},
	) {
		const normalizedCode = String(dto.planCode || '').trim().toUpperCase();
		const plan = PLAN_CATALOG[normalizedCode];
		if (!plan || (plan.priceMonthlyCop <= 0 && plan.priceYearlyCop <= 0)) {
			throw new BadRequestException(
				`El plan "${dto.planCode}" no es un plan de pago válido.`,
			);
		}

		const billingCycle: PaymentBillingCycle =
			dto.billingCycle === 'yearly' ? 'yearly' : 'monthly';
		const periodMonths = billingCycle === 'yearly' ? 12 : 1;
		const amountCop =
			billingCycle === 'yearly' ? plan.priceYearlyCop : plan.priceMonthlyCop;
		const amountInCents = Math.round(amountCop * 100);
		const currency = 'COP';

		const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
		const reference = `TEKE-${instituteId}-${Date.now()}-${rand}`;

		const tx = this.paymentRepo.create({
			reference,
			instituteId,
			userId: dto.userId ?? null,
			ownerEmail: dto.ownerEmail?.toLowerCase().trim() || null,
			provider: 'wompi',
			planCode: plan.code,
			billingCycle,
			periodMonths,
			amountInCents,
			currency,
			status: 'PENDING',
		});
		await this.paymentRepo.save(tx);

		const publicKey = process.env.WOMPI_PUBLIC_KEY || '';
		const integritySecret = process.env.WOMPI_INTEGRITY_SECRET || '';
		const integritySignature = integritySecret
			? createHash('sha256')
					.update(`${reference}${amountInCents}${currency}${integritySecret}`)
					.digest('hex')
			: '';

		const configured = Boolean(publicKey && integritySecret);
		const baseRedirect = dto.redirectUrl || process.env.WOMPI_REDIRECT_URL || '';
		const redirectWithRef = baseRedirect
			? `${baseRedirect}${baseRedirect.includes('?') ? '&' : '?'}wompi_ref=${encodeURIComponent(reference)}`
			: '';

		const params = new URLSearchParams();
		if (publicKey) params.set('public-key', publicKey);
		params.set('currency', currency);
		params.set('amount-in-cents', String(amountInCents));
		params.set('reference', reference);
		if (integritySignature) {
			params.set('signature:integrity', integritySignature);
		}
		if (redirectWithRef) {
			params.set('redirect-url', redirectWithRef);
		}
		if (tx.ownerEmail) {
			params.set('customer-data:email', tx.ownerEmail);
		}

		return {
			configured,
			environment: this.getWompiApiBase().includes('sandbox') ? 'sandbox' : 'production',
			publicKey: configured ? publicKey : null,
			reference,
			amountCop,
			amountInCents,
			currency,
			integritySignature: configured ? integritySignature : null,
			checkoutUrl: configured
				? `https://checkout.wompi.co/p/?${params.toString()}`
				: null,
			planCode: plan.code,
			planName: plan.name,
			billingCycle,
			periodMonths,
		};
	}

	private async applyApprovedPaymentTransaction(
		tx: PaymentTransaction,
	): Promise<SubscriptionEntitlements> {
		const entitlements = await this.applyPlanToSubscription(tx.instituteId, {
			planCode: tx.planCode,
			status: 'active',
			billingProvider: tx.provider,
			periodMonths: tx.periodMonths,
			ownerEmail: tx.ownerEmail || undefined,
			keepUserId: tx.userId || undefined,
			extendIfSamePlan: true,
		});
		tx.appliedAt = new Date();
		await this.paymentRepo.save(tx);
		return entitlements;
	}

	private verifyWompiEventChecksum(payload: any, headerChecksum?: string): boolean {
		const eventsSecret = process.env.WOMPI_EVENTS_SECRET;
		if (!eventsSecret) return true;

		const properties: string[] = payload?.signature?.properties || [];
		const checksum: string = payload?.signature?.checksum || headerChecksum || '';
		const timestamp = payload?.timestamp ?? '';
		if (!checksum || properties.length === 0) return false;

		const data = payload?.data || {};
		const values = properties.map((prop) => {
			return prop.split('.').reduce((acc: any, key: string) => acc?.[key], data) ?? '';
		});
		const concatenated = `${values.join('')}${timestamp}${eventsSecret}`;
		const expected = createHash('sha256').update(concatenated).digest('hex');
		return expected.toLowerCase() === checksum.toLowerCase();
	}

	async handleWompiWebhook(payload: any, headerChecksum?: string) {
		if (!this.verifyWompiEventChecksum(payload, headerChecksum)) {
			throw new ForbiddenException('Firma de webhook Wompi inválida.');
		}

		const eventType = payload?.event;
		const transaction = payload?.data?.transaction;
		if (eventType !== 'transaction.updated' || !transaction?.reference) {
			return { received: true, ignored: true };
		}

		const tx = await this.paymentRepo.findOne({
			where: { reference: transaction.reference },
		});
		if (!tx) {
			this.logger.warn(`Webhook Wompi: referencia ${transaction.reference} no encontrada.`);
			return { received: true, notFound: true };
		}

		const incomingStatus = String(transaction.status || '').toUpperCase() as PaymentTransactionStatus;
		tx.externalTransactionId = transaction.id || tx.externalTransactionId;
		tx.status = incomingStatus || tx.status;
		tx.rawPayload = JSON.stringify(payload);
		await this.paymentRepo.save(tx);

		if (incomingStatus === 'APPROVED' && !tx.appliedAt) {
			await this.applyApprovedPaymentTransaction(tx);
		}

		return { received: true, reference: tx.reference, status: tx.status };
	}

	async verifyWompiReference(instituteId: number, reference: string) {
		const tx = await this.paymentRepo.findOne({
			where: { reference, instituteId },
		});
		if (!tx) {
			throw new NotFoundException(`Transacción "${reference}" no encontrada.`);
		}

		if (tx.status === 'PENDING' && process.env.WOMPI_PUBLIC_KEY) {
			try {
				const url = `${this.getWompiApiBase()}/transactions?reference=${encodeURIComponent(reference)}`;
				const resp = await fetch(url);
				if (resp.ok) {
					const json: any = await resp.json();
					const remote = Array.isArray(json?.data) ? json.data[0] : json?.data;
					if (remote?.status) {
						tx.externalTransactionId = remote.id || tx.externalTransactionId;
						tx.status = String(remote.status).toUpperCase() as PaymentTransactionStatus;
						tx.rawPayload = JSON.stringify(remote);
						await this.paymentRepo.save(tx);
					}
				}
			} catch (err: any) {
				this.logger.warn(`Error consultando Wompi para ${reference}: ${err?.message}`);
			}
		}

		let entitlements: SubscriptionEntitlements;
		if (tx.status === 'APPROVED' && !tx.appliedAt) {
			entitlements = await this.applyApprovedPaymentTransaction(tx);
		} else {
			entitlements = await this.getEntitlements(instituteId);
		}

		return {
			reference: tx.reference,
			status: tx.status,
			planCode: tx.planCode,
			billingCycle: tx.billingCycle,
			applied: Boolean(tx.appliedAt),
			entitlements,
		};
	}

	// =========================================================================
	// GOOGLE PLAY BILLING (VERIFICACIÓN + RTDN PUB/SUB)
	// =========================================================================

	private async getGooglePlayAccessToken(): Promise<string | null> {
		const rawJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
		if (!rawJson) return null;

		const creds = JSON.parse(rawJson);
		const now = Math.floor(Date.now() / 1000);
		const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
		const claim = Buffer.from(
			JSON.stringify({
				iss: creds.client_email,
				scope: 'https://www.googleapis.com/auth/androidpublisher',
				aud: 'https://oauth2.googleapis.com/token',
				iat: now,
				exp: now + 3600,
			}),
		).toString('base64url');

		const signer = createSign('RSA-SHA256');
		signer.update(`${header}.${claim}`);
		const signature = signer.sign(creds.private_key, 'base64url');
		const jwt = `${header}.${claim}.${signature}`;

		const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion: jwt,
			}).toString(),
		});
		if (!tokenResp.ok) {
			throw new ForbiddenException('No se pudo autenticar con Google Play Developer API.');
		}
		const tokenData: any = await tokenResp.json();
		return tokenData.access_token;
	}

	async verifyPlayStorePurchase(
		instituteId: number,
		dto: {
			productId: string;
			purchaseToken: string;
			billingCycle?: PaymentBillingCycle;
			ownerEmail?: string;
			periodMonths?: number;
			keepUserId?: number;
		},
	): Promise<SubscriptionEntitlements> {
		const normalizedCode = String(dto.productId || '')
			.trim()
			.toUpperCase()
			.replace(/_(MONTHLY|YEARLY)$/, '');
		const plan = PLAN_CATALOG[normalizedCode];
		if (!plan) {
			throw new NotFoundException(
				`Producto de Play Store "${dto.productId}" no reconocido en el catálogo.`,
			);
		}

		const isYearlyProduct =
			dto.billingCycle === 'yearly' ||
			String(dto.productId || '').toUpperCase().endsWith('_YEARLY');
		const periodMonths = isYearlyProduct ? 12 : (dto.periodMonths ?? 1);

		const accessToken = await this.getGooglePlayAccessToken();
		if (accessToken) {
			const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.teke.educacion';
			const endpoint = plan.isAddon
				? `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/products/${encodeURIComponent(dto.productId)}/tokens/${encodeURIComponent(dto.purchaseToken)}`
				: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptionsv2/tokens/${encodeURIComponent(dto.purchaseToken)}`;

			const verifyResp = await fetch(endpoint, {
				headers: { Authorization: `Bearer ${accessToken}` },
			});
			if (!verifyResp.ok) {
				throw new ForbiddenException({
					code: 'PLAYSTORE_PURCHASE_INVALID',
					message: 'Google Play no confirmó la validez de esta compra.',
				});
			}
		} else {
			if (process.env.NODE_ENV === 'production' && process.env.ALLOW_UNVERIFIED_PLAYSTORE !== 'true') {
				throw new ForbiddenException({
					code: 'PLAYSTORE_NOT_CONFIGURED',
					message: 'La verificación de Google Play no está configurada en el servidor.',
				});
			}
			this.logger.warn(
				'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON no configurado: activando compra Play Store en modo sandbox/desarrollo.',
			);
		}

		const tx = this.paymentRepo.create({
			reference: `PLAY-${instituteId}-${Date.now()}`,
			instituteId,
			userId: dto.keepUserId ?? null,
			ownerEmail: dto.ownerEmail?.toLowerCase().trim() || null,
			provider: 'playstore',
			externalTransactionId: dto.purchaseToken,
			planCode: plan.code,
			billingCycle: isYearlyProduct ? 'yearly' : 'monthly',
			periodMonths,
			amountInCents:
				(isYearlyProduct ? plan.priceYearlyCop : plan.priceMonthlyCop) * 100,
			currency: 'COP',
			status: 'APPROVED',
			appliedAt: new Date(),
		});
		await this.paymentRepo.save(tx);

		return this.applyPlanToSubscription(instituteId, {
			planCode: plan.code,
			status: 'active',
			billingProvider: 'playstore',
			periodMonths,
			ownerEmail: dto.ownerEmail,
			keepUserId: dto.keepUserId,
			playStorePurchaseToken: dto.purchaseToken,
		});
	}

	async handlePlayStoreRtdn(body: any) {
		const encoded = body?.message?.data;
		if (!encoded) return { received: true, ignored: true };

		const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
		const subNotif = decoded?.subscriptionNotification;
		if (!subNotif?.purchaseToken) return { received: true, ignored: true };

		const sub = await this.subRepo.findOne({
			where: { playStorePurchaseToken: subNotif.purchaseToken },
		});
		if (!sub) return { received: true, notFound: true };

		// Notification types: 2 = RENEWED, 3 = CANCELED, 6 = IN_GRACE_PERIOD, 13 = EXPIRED
		const type = Number(subNotif.notificationType);
		if (type === 2) {
			const nextEnd = new Date();
			nextEnd.setMonth(nextEnd.getMonth() + 1);
			const grace = new Date(nextEnd);
			grace.setDate(grace.getDate() + 7);
			sub.status = 'active';
			sub.currentPeriodEnd = nextEnd;
			sub.graceUntil = grace;
		} else if (type === 6) {
			sub.status = 'grace_period';
		} else if (type === 3) {
			sub.status = 'cancelled';
		} else if (type === 13) {
			sub.status = 'expired';
		}
		await this.subRepo.save(sub);
		return { received: true, instituteId: sub.instituteId, notificationType: type };
	}

	// =========================================================================
	// PANEL DE ADMINISTRACIÓN EN LA NUBE (SUPERADMIN)
	// =========================================================================

	async getAdminOverview() {
		const institutes = await this.instituteRepo.find({
			relations: ['owner'],
			order: { id: 'ASC' },
		});
		const courseRepo = this.instituteRepo.manager.getRepository(Course);
		const items = [];

		for (const inst of institutes) {
			const sub = await this.getOrCreateSubscription(
				inst.id,
				inst.owner?.email || null,
			);
			const entitlements = await this.getEntitlements(inst.id);
			const totalUsersCount = await this.userRepo.count({
				where: { institute: { id: inst.id } },
			});
			const coursesCount = await courseRepo.count({
				where: { institute: { id: inst.id } },
			});

			items.push({
				instituteId: inst.id,
				name: inst.name,
				exist: inst.exist,
				owner: inst.owner
					? {
							id: inst.owner.id,
							name: inst.owner.name,
							lastName: inst.owner.lastName,
							code: inst.owner.code,
							email: inst.owner.email,
						}
					: null,
				totalUsersCount,
				coursesCount,
				extraStorageBytes: Number(sub.extraStorageBytes || 0),
				maxTeachersOverride: sub.maxTeachersOverride,
				maxStorageBytesOverride:
					sub.maxStorageBytesOverride !== null &&
					sub.maxStorageBytesOverride !== undefined
						? Number(sub.maxStorageBytesOverride)
						: null,
				aiCreditsOverride:
					sub.aiCreditsOverride !== null && sub.aiCreditsOverride !== undefined
						? Number(sub.aiCreditsOverride)
						: null,
				entitlements,
			});
		}

		return items;
	}

	async getAdminInstituteUsers(instituteId: number) {
		const users = await this.userRepo.find({
			where: { institute: { id: instituteId } },
			order: { id: 'ASC' },
		});
		return users.map((u) => ({
			id: u.id,
			name: u.name,
			lastName: u.lastName,
			code: u.code,
			email: u.email,
			rol: u.rol,
			exist: u.exist,
		}));
	}

	async adminAdjustMonths(instituteId: number, deltaMonths: number) {
		const delta = Math.trunc(Number(deltaMonths || 0));
		if (!delta || delta < -120 || delta > 120) {
			throw new BadRequestException(
				'deltaMonths debe ser un entero distinto de 0 entre -120 y 120.',
			);
		}
		const sub = await this.getOrCreateSubscription(instituteId);
		const plan = PLAN_CATALOG[sub.planCode] || PLAN_CATALOG.FREE_TRIAL;
		const now = new Date();

		const baseEnd = sub.currentPeriodEnd
			? new Date(sub.currentPeriodEnd)
			: new Date(now);
		const newEnd = new Date(baseEnd);
		newEnd.setMonth(newEnd.getMonth() + delta);

		const grace = new Date(newEnd);
		grace.setDate(grace.getDate() + 7);

		if (!sub.currentPeriodStart) {
			sub.currentPeriodStart = now;
		}
		sub.currentPeriodEnd = newEnd;
		sub.graceUntil = plan.allowCloudSync ? grace : null;

		if (newEnd > now) {
			if (sub.status === 'expired' || sub.status === 'grace_period') {
				sub.status = sub.planCode === 'FREE_TRIAL' ? 'trial' : 'active';
			}
		} else {
			sub.status = 'expired';
		}

		await this.subRepo.save(sub);
		return this.getEntitlements(instituteId);
	}

	async adminUpdateSubscription(
		instituteId: number,
		dto: {
			planCode?: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			currentPeriodEnd?: string | null;
			extraStorageGb?: number;
			maxTeachersOverride?: number | null;
			maxStorageBytesOverride?: number | null;
			aiCreditsOverride?: number | null;
			aiCreditsUsed?: number;
			ownerEmail?: string | null;
			keepUserId?: number;
		},
	) {
		const sub = await this.getOrCreateSubscription(instituteId, dto.ownerEmail);

		if (dto.planCode) {
			const plan = PLAN_CATALOG[dto.planCode];
			if (!plan || plan.isAddon) {
				throw new NotFoundException(
					`Plan ${dto.planCode} no encontrado en el catálogo.`,
				);
			}
			sub.planCode = plan.code;
		}
		if (dto.status) sub.status = dto.status;
		if (dto.billingProvider) sub.billingProvider = dto.billingProvider;
		if (dto.ownerEmail !== undefined) {
			sub.ownerEmail = dto.ownerEmail
				? dto.ownerEmail.toLowerCase().trim()
				: null;
		}
		if (dto.extraStorageGb !== undefined) {
			sub.extraStorageBytes =
				Math.max(0, Number(dto.extraStorageGb)) * 1024 * 1024 * 1024;
		}
		if (dto.maxTeachersOverride !== undefined) {
			sub.maxTeachersOverride =
				dto.maxTeachersOverride !== null ? Number(dto.maxTeachersOverride) : null;
		}
		if (dto.maxStorageBytesOverride !== undefined) {
			sub.maxStorageBytesOverride =
				dto.maxStorageBytesOverride !== null
					? Number(dto.maxStorageBytesOverride)
					: null;
		}
		if (dto.aiCreditsOverride !== undefined) {
			sub.aiCreditsOverride =
				dto.aiCreditsOverride !== null ? Number(dto.aiCreditsOverride) : null;
		}
		if (dto.aiCreditsUsed !== undefined) {
			sub.aiCreditsUsed = Math.max(0, Number(dto.aiCreditsUsed || 0));
		}
		if (dto.currentPeriodEnd !== undefined) {
			if (dto.currentPeriodEnd) {
				const end = new Date(dto.currentPeriodEnd);
				const plan = PLAN_CATALOG[sub.planCode] || PLAN_CATALOG.FREE_TRIAL;
				const grace = new Date(end);
				grace.setDate(grace.getDate() + 7);
				sub.currentPeriodEnd = end;
				sub.graceUntil = plan.allowCloudSync ? grace : null;
			} else {
				sub.currentPeriodEnd = null;
				sub.graceUntil = null;
			}
		}

		await this.subRepo.save(sub);

		const plan = PLAN_CATALOG[sub.planCode] || PLAN_CATALOG.FREE_TRIAL;
		const effectiveMaxTeachers =
			sub.maxTeachersOverride !== null && sub.maxTeachersOverride !== undefined
				? Number(sub.maxTeachersOverride)
				: plan.maxTeachers;
		await this.deactivateExcessTeachers(
			instituteId,
			effectiveMaxTeachers,
			dto.keepUserId,
		);

		return this.getEntitlements(instituteId);
	}

	async adminUpdateUserStatus(
		userId: number,
		dto: { exist?: boolean; rol?: string },
	) {
		const user = await this.userRepo.findOne({ where: { id: userId } });
		if (!user) {
			throw new NotFoundException(`Usuario #${userId} no encontrado.`);
		}
		if (dto.exist !== undefined) user.exist = Boolean(dto.exist);
		if (dto.rol) user.rol = dto.rol;
		await this.userRepo.save(user);
		return {
			id: user.id,
			name: user.name,
			lastName: user.lastName,
			code: user.code,
			email: user.email,
			rol: user.rol,
			exist: user.exist,
		};
	}

	async getAdminTransactions(limit = 100) {
		return this.paymentRepo.find({
			order: { id: 'DESC' },
			take: Math.min(500, Math.max(1, Number(limit || 100))),
		});
	}

	async getAdminRedemptions(limit = 100) {
		return this.redemptionRepo.find({
			order: { id: 'DESC' },
			take: Math.min(500, Math.max(1, Number(limit || 100))),
		});
	}
}
