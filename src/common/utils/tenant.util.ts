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

/**
 * Indica si el usuario tiene rol SuperAdmin de plataforma.
 */
export function isSuperAdmin(user: any): boolean {
	return user?.rol === Role.SuperAdmin;
}

/**
 * Indica si el usuario es administrador global (SuperAdmin o Admin).
 */
export function isGlobalAdmin(user: any): boolean {
	return user?.rol === Role.SuperAdmin || user?.rol === Role.Admin;
}

/**
 * Indica si el usuario puede administrar una institución específica:
 * SuperAdmin o Admin siempre; Director solo si pertenece a la institución.
 */
export function canManageInstitute(
	user: any,
	instituteId?: number | string | null,
	includeDirector = true,
): boolean {
	if (!user) return false;
	if (isGlobalAdmin(user)) return true;
	if (
		includeDirector &&
		user.rol === Role.Director &&
		instituteId !== undefined &&
		instituteId !== null &&
		Number(user.institute?.id) === Number(instituteId)
	) {
		return true;
	}
	return false;
}
