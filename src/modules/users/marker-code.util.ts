import { EntityManager, Repository } from 'typeorm';
import { User } from './user.entity';
import { EnrollmentStatus, UserToCourse } from './userToCourse.entity';

/**
 * Capacidad máxima de la matriz 6×6 (4×4 bits internos = 65,536 menos 256
 * patrones rotacionalmente simétricos). Debe coincidir con `MAX_ID` en el frontend.
 */
export const MAX_MARKER_CODE = 65280;

const STUDENT_ROLES = new Set(['student', 'user']);
const PROTECTED_ENROLLMENT_STATUSES = [
	EnrollmentStatus.MATRICULADO,
	EnrollmentStatus.RETIRADO,
	EnrollmentStatus.DESERTOR,
];

export function isStudentRole(rol?: string | null): boolean {
	return Boolean(rol && STUDENT_ROLES.has(rol));
}

/**
 * Libera (`markerCode = null`) los códigos de estudiantes que ya egresaron
 * (tienen al menos una matrícula `EGRESADO` y ninguna `MATRICULADO`, `RETIRADO`
 * o `DESERTOR`) o fueron eliminados con soft-delete.
 */
export async function releaseGraduatedMarkerCodes(
	manager: EntityManager,
	userIds?: number[],
): Promise<number> {
	const userRepo = manager.getRepository(User);
	const utcRepo = manager.getRepository(UserToCourse);

	const candidatesQb = userRepo
		.createQueryBuilder('u')
		.withDeleted()
		.select(['u.id'])
		.where('u.markerCode IS NOT NULL');

	if (userIds && userIds.length > 0) {
		candidatesQb.andWhere('u.id IN (:...userIds)', { userIds });
	}

	const candidates = await candidatesQb.getMany();
	if (candidates.length === 0) return 0;

	const candidateIds = candidates.map((u) => u.id);

	// Usuarios que aún tienen matrícula activa, retirada o desertora (pueden regresar)
	const protectedRows = await utcRepo
		.createQueryBuilder('utc')
		.select('DISTINCT utc.userId', 'userId')
		.where('utc.userId IN (:...candidateIds)', { candidateIds })
		.andWhere('utc.enrollmentStatus IN (:...protectedStatuses)', {
			protectedStatuses: PROTECTED_ENROLLMENT_STATUSES,
		})
		.getRawMany();
	const protectedSet = new Set(protectedRows.map((r) => Number(r.userId)));

	// Usuarios que tienen al menos una matrícula EGRESADO
	const graduatedRows = await utcRepo
		.createQueryBuilder('utc')
		.select('DISTINCT utc.userId', 'userId')
		.where('utc.userId IN (:...candidateIds)', { candidateIds })
		.andWhere('utc.enrollmentStatus = :egresado', {
			egresado: EnrollmentStatus.EGRESADO,
		})
		.getRawMany();
	const graduatedSet = new Set(graduatedRows.map((r) => Number(r.userId)));

	// También liberar los que tienen soft-delete
	const softDeletedRows = await userRepo
		.createQueryBuilder('u')
		.withDeleted()
		.select('u.id', 'id')
		.where('u.id IN (:...candidateIds)', { candidateIds })
		.andWhere('u.deletedAt IS NOT NULL')
		.getRawMany();
	const softDeletedSet = new Set(softDeletedRows.map((r) => Number(r.id)));

	const toReleaseIds = candidateIds.filter(
		(id) =>
			softDeletedSet.has(id) ||
			(graduatedSet.has(id) && !protectedSet.has(id)),
	);

	if (toReleaseIds.length === 0) return 0;

	await userRepo
		.createQueryBuilder()
		.withDeleted()
		.update(User)
		.set({ markerCode: null })
		.where('id IN (:...toReleaseIds)', { toReleaseIds })
		.execute();

	return toReleaseIds.length;
}

/**
 * Calcula el siguiente `markerCode` disponible (1..65280) para una institución.
 * Asigna secuencialmente hasta `MAX_MARKER_CODE`; al alcanzarlo, recicla los
 * huecos liberados por egresados o usuarios eliminados.
 */
export async function allocateNextMarkerCode(
	manager: EntityManager,
	instituteId: number,
): Promise<number> {
	const userRepo: Repository<User> = manager.getRepository(User);

	const maxRow = await userRepo
		.createQueryBuilder('u')
		.withDeleted()
		.select('MAX(u.markerCode)', 'maxCode')
		.where('u.instituteId = :instituteId', { instituteId })
		.andWhere('u.markerCode IS NOT NULL')
		.getRawOne();

	const maxCode = Number(maxRow?.maxCode || 0);
	if (maxCode < MAX_MARKER_CODE) {
		return maxCode + 1;
	}

	// Si ya se alcanzó el tope secuencial, liberar egresados y buscar el primer hueco libre
	await releaseGraduatedMarkerCodes(manager);

	const usedRows = await userRepo
		.createQueryBuilder('u')
		.withDeleted()
		.select('u.markerCode', 'markerCode')
		.where('u.instituteId = :instituteId', { instituteId })
		.andWhere('u.markerCode IS NOT NULL')
		.getRawMany();

	const used = new Set(usedRows.map((r) => Number(r.markerCode)));
	for (let candidate = 1; candidate <= MAX_MARKER_CODE; candidate += 1) {
		if (!used.has(candidate)) {
			return candidate;
		}
	}

	throw new Error(
		`Se alcanzó el límite de ${MAX_MARKER_CODE} códigos de marcador activos en la institución ${instituteId}.`,
	);
}
