import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional } from 'class-validator';

export class AnnualReportQueryDto {
	@ApiProperty({ required: false, description: 'Institución; por defecto la del usuario' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	instituteId?: number;

	@ApiProperty({ required: false, description: 'Grado académico (EducationGradeLevel); filtra los cursos del consolidado' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	gradeLevelId?: number;

	@ApiProperty({ required: false, description: 'Curso; si se omite se consolidan todos los cursos' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;
}
