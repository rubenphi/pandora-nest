import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { SyncFileManifest } from '../sync/entities/sync-file-manifest.entity';
import { User } from '../users/user.entity';
import {
	BillingProvider,
	InstituteSubscription,
	SubscriptionStatus,
} from './entities/institute-subscription.entity';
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
}

@Injectable()
export class SubscriptionsService {
	constructor(
		@InjectRepository(InstituteSubscription)
		private readonly subRepo: Repository<InstituteSubscription>,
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

	async countInstitutesByOwnerEmail(ownerEmail: string): Promise<number> {
		if (!ownerEmail) return 0;
		return this.subRepo.count({ where: { ownerEmail: ownerEmail.toLowerCase().trim() } });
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
		},
	): Promise<SubscriptionEntitlements> {
		const plan = PLAN_CATALOG[dto.planCode];
		if (!plan || plan.isAddon) {
			throw new NotFoundException(`Plan ${dto.planCode} no encontrado en el catálogo.`);
		}
		const sub = await this.getOrCreateSubscription(instituteId, dto.ownerEmail);
		const now = new Date();
		const months = dto.periodMonths ?? 1;
		const end = new Date(now);
		end.setMonth(end.getMonth() + months);
		const grace = new Date(end);
		grace.setDate(grace.getDate() + 7);

		sub.planCode = plan.code;
		sub.status = dto.status || (plan.code === 'FREE_TRIAL' ? 'trial' : 'active');
		sub.billingProvider = dto.billingProvider || 'manual';
		sub.currentPeriodStart = now;
		sub.currentPeriodEnd = end;
		sub.graceUntil = plan.allowCloudSync ? grace : null;
		if (dto.extraStorageGb !== undefined) {
			sub.extraStorageBytes = Math.max(0, dto.extraStorageGb) * 1024 * 1024 * 1024;
		}
		if (dto.ownerEmail) {
			sub.ownerEmail = dto.ownerEmail.toLowerCase().trim();
		}
		await this.subRepo.save(sub);
		return this.getEntitlements(instituteId);
	}

	async verifyPlayStorePurchase(
		instituteId: number,
		dto: {
			productId: string;
			purchaseToken: string;
			ownerEmail?: string;
			periodMonths?: number;
		},
	): Promise<SubscriptionEntitlements> {
		const normalizedCode = String(dto.productId || '')
			.trim()
			.toUpperCase();
		const plan = PLAN_CATALOG[normalizedCode];
		if (!plan) {
			throw new NotFoundException(
				`Producto de Play Store "${dto.productId}" no reconocido en el catálogo.`,
			);
		}

		const sub = await this.getOrCreateSubscription(instituteId, dto.ownerEmail);
		sub.billingProvider = 'playstore';
		sub.playStorePurchaseToken = dto.purchaseToken;
		if (dto.ownerEmail) {
			sub.ownerEmail = dto.ownerEmail.toLowerCase().trim();
		}

		if (plan.isAddon) {
			sub.extraStorageBytes =
				Number(sub.extraStorageBytes || 0) + Number(plan.maxStorageBytes || 0);
			await this.subRepo.save(sub);
			return this.getEntitlements(instituteId);
		}

		const now = new Date();
		const months = dto.periodMonths ?? 1;
		const end = new Date(now);
		end.setMonth(end.getMonth() + months);
		const grace = new Date(end);
		grace.setDate(grace.getDate() + 7);

		sub.planCode = plan.code;
		sub.status = 'active';
		sub.currentPeriodStart = now;
		sub.currentPeriodEnd = end;
		sub.graceUntil = plan.allowCloudSync ? grace : null;

		await this.subRepo.save(sub);
		return this.getEntitlements(instituteId);
	}

	async redeemBetaCode(
		instituteId: number,
		code: string,
		ownerEmail?: string,
	): Promise<SubscriptionEntitlements> {
		const expected = (process.env.BETA_PROMO_CODE || 'TEKEBETA2026').trim().toUpperCase();
		const provided = String(code || '').trim().toUpperCase();
		if (!provided || provided !== expected) {
			throw new ForbiddenException({
				code: 'INVALID_BETA_CODE',
				message: 'El código promocional beta no es válido.',
			});
		}
		return this.updatePlan(instituteId, {
			planCode: 'BETA_TESTER_1Y',
			status: 'active',
			billingProvider: 'manual',
			periodMonths: 12,
			ownerEmail,
		});
	}
}
