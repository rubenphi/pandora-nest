import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional } from 'class-validator';

export class PeriodSummaryQueryDto {
	@ApiProperty({ required: false, description: 'Institución; por defecto la del usuario' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	instituteId?: number;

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

	@ApiProperty({ description: 'Periodo' })
	@Type(() => Number)
	@IsInt()
	periodId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;
}
