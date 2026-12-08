import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional } from 'class-validator';

export class SabanaQueryDto {
	@ApiProperty({ required: false, description: 'Institución; por defecto la del usuario' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	instituteId?: number;

	@ApiProperty({ required: false, description: 'Sede; filtra los cursos por sede' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	sedeId?: number;

	@ApiProperty({ required: false, description: 'Grado académico (EducationGradeLevel)' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	gradeLevelId?: number;

	@ApiProperty({ required: false, description: 'Curso; si se omite se consolidan todos los cursos del filtro' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@ApiProperty({ required: false, description: 'Periodo; si se omite y mode=annual devuelve consolidado final F' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	periodId?: number;

	@ApiProperty({ required: false, enum: ['period', 'annual'], description: 'Modo de consulta: period o annual (F)' })
	@IsOptional()
	@IsIn(['period', 'annual'])
	mode?: 'period' | 'annual';

	@ApiProperty({ required: false, description: 'Incluir historial de todos los periodos (1P-4P + F)' })
	@IsOptional()
	@Transform(({ value }) => value === true || value === 'true' || value === '1')
	@IsBoolean()
	history?: boolean;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;
}
