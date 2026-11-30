import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNumber, IsOptional } from 'class-validator';
import { Role } from 'src/modules/auth/roles.decorator';

/** Roles válidos dentro de un curso. `directorCurso` no otorga permisos globales. */
const COURSE_ROLES = [
	Role.Student,
	Role.Teacher,
	Role.Coordinator,
	Role.DirectorCurso,
	Role.Admin,
];

export class AddUserToCourseDto {
	@ApiProperty()
	@IsNumber()
	userId: number;

	@ApiProperty({ enum: COURSE_ROLES })
	@IsIn(COURSE_ROLES)
	rol: Role;

	@ApiProperty()
	@IsNumber()
	year: number;

	@ApiProperty({ required: false, default: true })
	@IsBoolean()
	@IsOptional()
	active: boolean;
}
