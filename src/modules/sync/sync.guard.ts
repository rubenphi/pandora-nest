import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@Injectable()
export class SyncAuthGuard extends JwtAuthGuard {
	async canActivate(context: ExecutionContext): Promise<boolean> {
		const req = context.switchToHttp().getRequest();
		const expectedKey = process.env.SYNC_API_KEY || 'pandora-sync-key-2026';
		const providedKey = req?.headers?.['x-sync-key'];

		if (providedKey && String(providedKey) === expectedKey) {
			const rawInst = req?.headers?.['x-institute-id'];
			const parsedInst = rawInst ? parseInt(String(rawInst), 10) : NaN;
			req.user = {
				id: 0,
				rol: 'sync_client',
				institute: {
					id: !Number.isNaN(parsedInst) && parsedInst > 0 ? parsedInst : 1,
				},
			};
			return true;
		}

		try {
			const ok = await super.canActivate(context);
			return Boolean(ok);
		} catch (_) {
			throw new UnauthorizedException('No autorizado para sincronización');
		}
	}
}
