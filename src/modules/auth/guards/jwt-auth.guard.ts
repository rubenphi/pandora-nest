import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Role } from '../roles.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
	handleRequest(err: any, user: any, info: any, context: ExecutionContext) {
		const resolvedUser = super.handleRequest(err, user, info, context);
		if (resolvedUser && resolvedUser.rol === Role.SuperAdmin && context) {
			const req = context.switchToHttp().getRequest();
			const rawHeader = req?.headers?.['x-institute-id'];
			const parsed = rawHeader ? parseInt(String(rawHeader), 10) : NaN;
			if (!Number.isNaN(parsed) && parsed > 0) {
				resolvedUser.institute = {
					...(resolvedUser.institute || {}),
					id: parsed,
				};
			}
		}
		return resolvedUser;
	}
}
