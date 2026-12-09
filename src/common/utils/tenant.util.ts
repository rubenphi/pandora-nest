import { ForbiddenException } from '@nestjs/common';
import { Role } from '../../modules/auth/roles.decorator';

/**
 * Resuelve y valida el instituteId efectivo del usuario autenticado.
 * Solo Role.SuperAdmin puede operar sobre un requestedInstituteId distinto al propio.
 * Para cualquier otro rol, lanza ForbiddenException si intenta acceder a otra institución.
 */
export function resolveUserInstituteId(
	user: any,
	requestedInstituteId?: number | string | null,
): number {
	const isSuperAdmin = user?.rol === Role.SuperAdmin;
	const userInstId = user?.institute?.id ? Number(user.institute.id) : null;

	if (
		requestedInstituteId !== undefined &&
		requestedInstituteId !== null &&
		requestedInstituteId !== ''
	) {
		const reqId = Number(requestedInstituteId);
		if (!Number.isNaN(reqId) && reqId > 0) {
			if (isSuperAdmin) {
				return reqId;
			}
			if (userInstId && reqId !== userInstId) {
				throw new ForbiddenException(
					'No tienes permiso para acceder a datos de otra institución.',
				);
			}
		}
	}

	if (!userInstId) {
		throw new ForbiddenException('El usuario no tiene una institución asociada.');
	}

	return userInstId;
}
