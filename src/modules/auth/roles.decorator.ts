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

export const Roles = (...args: string[]) => SetMetadata('roles', args);
