import { SetMetadata } from '@nestjs/common';

export enum Role {
	SuperAdmin = 'superadmin',
	Admin = 'admin',
	User = 'user',
	Teacher = 'teacher',
	Student = 'student',
	// Rol global: rector/directivo institucional (máximo cargo bajo Admin).
	Director = 'director',
	// Rol solo de asignación a curso; no otorga permisos globales.
	DirectorCurso = 'directorCurso',
	Coordinator = 'coordinator',
	Guardian = 'guardian',
}

export const ROLE_HIERARCHY: Record<string, number> = {
	[Role.SuperAdmin]: 100,
	[Role.Admin]: 80,
	[Role.Director]: 60,
	[Role.Coordinator]: 40,
	[Role.Teacher]: 20,
	[Role.DirectorCurso]: 20,
	[Role.Guardian]: 10,
	[Role.Student]: 10,
	[Role.User]: 10,
};

export function getRoleLevel(role?: string | null): number {
	if (!role) return 0;
	return ROLE_HIERARCHY[role] ?? 0;
}

export function isSchoolAdmin(role?: string | null): boolean {
	return role === Role.Admin || role === Role.SuperAdmin;
}

export const Roles = (...args: string[]) => SetMetadata('roles', args);
