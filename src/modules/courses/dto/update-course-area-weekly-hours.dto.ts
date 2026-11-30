import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateCourseAreaWeeklyHoursDto {
	@ApiProperty({
		description: 'Año lectivo al que aplica la intensidad horaria',
		example: 2026,
	})
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty({
		description: 'Horas semanales (1-40). Enviar null para dejarla sin definir.',
		required: false,
		nullable: true,
		minimum: 1,
		maximum: 40,
	})
	@IsOptional()
	@IsInt()
	@Min(1)
	@Max(40)
	weeklyHours?: number | null;
}
