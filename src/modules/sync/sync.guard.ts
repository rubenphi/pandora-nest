import {
	ExecutionContext,
	HttpException,
	HttpStatus,
	Injectable,
	UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

interface RateEntry {
	count: number;
	resetAt: number;
	failedAuth: number;
	blockedUntil: number;
}

@Injectable()
export class SyncAuthGuard extends JwtAuthGuard {
	private static readonly ipTracker = new Map<string, RateEntry>();
	private static readonly WINDOW_MS = 60_000;
	private static readonly MAX_REQ_PER_MIN = 2000;
	private static readonly MAX_FAILED_KEY_ATTEMPTS = 10;
	private static readonly BLOCK_DURATION_MS = 5 * 60_000;

	private getClientIp(req: any): string {
		const fwd = req?.headers?.['x-forwarded-for'];
		if (typeof fwd === 'string' && fwd.trim()) {
			return fwd.split(',')[0].trim();
		}
		return String(req?.ip || req?.socket?.remoteAddress || 'unknown');
	}

	private safeEquals(a: string, b: string): boolean {
		const bufA = Buffer.from(a, 'utf8');
		const bufB = Buffer.from(b, 'utf8');
		if (bufA.length !== bufB.length) return false;
		return timingSafeEqual(bufA, bufB);
	}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const req = context.switchToHttp().getRequest();
		const ip = this.getClientIp(req);
		const now = Date.now();

		let entry = SyncAuthGuard.ipTracker.get(ip);
		if (!entry || now > entry.resetAt) {
			entry = {
				count: 0,
				resetAt: now + SyncAuthGuard.WINDOW_MS,
				failedAuth: entry && now <= entry.blockedUntil ? entry.failedAuth : 0,
				blockedUntil: entry ? entry.blockedUntil : 0,
			};
			SyncAuthGuard.ipTracker.set(ip, entry);
		}

		if (entry.blockedUntil > now) {
			throw new HttpException(
				'Demasiados intentos fallidos. Intenta más tarde.',
				HttpStatus.TOO_MANY_REQUESTS,
			);
		}

		entry.count += 1;
		if (entry.count > SyncAuthGuard.MAX_REQ_PER_MIN) {
			throw new HttpException(
				'Límite de peticiones de sincronización excedido.',
				HttpStatus.TOO_MANY_REQUESTS,
			);
		}

		const expectedKey = (process.env.SYNC_API_KEY || '').trim();
		const providedKey = req?.headers?.['x-sync-key'];

		if (providedKey !== undefined) {
			if (
				expectedKey &&
				this.safeEquals(String(providedKey).trim(), expectedKey)
			) {
				entry.failedAuth = 0;
				const rawInst = req?.headers?.['x-institute-id'];
				const parsedInst = rawInst ? parseInt(String(rawInst), 10) : NaN;
				const rawInstUuid = req?.headers?.['x-institute-uuid'];
				const rawUserUuid = req?.headers?.['x-user-uuid'];
				const rawSyncTarget = req?.headers?.['x-sync-target'];
				req.user = {
					id: 0,
					rol: 'sync_client',
					institute: {
						id: !Number.isNaN(parsedInst) && parsedInst > 0 ? parsedInst : 1,
					},
					_syncInstituteUuid:
						typeof rawInstUuid === 'string' && rawInstUuid.trim()
							? rawInstUuid.trim()
							: undefined,
					_syncUserUuid:
						typeof rawUserUuid === 'string' && rawUserUuid.trim()
							? rawUserUuid.trim()
							: undefined,
					_syncTarget:
						typeof rawSyncTarget === 'string' && rawSyncTarget.trim()
							? rawSyncTarget.trim()
							: undefined,
				};
				return true;
			}

			if (req?.headers?.['authorization']) {
				try {
					const ok = await super.canActivate(context);
					if (ok) {
						entry.failedAuth = 0;
						return true;
					}
				} catch (_) {
					// Si el JWT también falla, contar como intento fallido
				}
			}

			entry.failedAuth += 1;
			if (entry.failedAuth >= SyncAuthGuard.MAX_FAILED_KEY_ATTEMPTS) {
				entry.blockedUntil = now + SyncAuthGuard.BLOCK_DURATION_MS;
			}
			throw new UnauthorizedException('Clave de sincronización inválida');
		}

		try {
			const ok = await super.canActivate(context);
			return Boolean(ok);
		} catch (_) {
			throw new UnauthorizedException('No autorizado para sincronización');
		}
	}
}
