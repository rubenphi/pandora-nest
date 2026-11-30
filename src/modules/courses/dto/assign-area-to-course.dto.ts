import {
	IsNumber,
	IsDateString,
	IsBoolean,
	IsOptional,
	IsInt,
	Min,
	Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class AssignAreaToCourseDto {
	@ApiProperty()
	@IsNumber()
	areaId: number;

	@ApiProperty({ type: String, format: 'date' })
	@IsDateString()
	start_date: Date;

	@ApiProperty({ type: String, format: 'date', required: false })
	@IsOptional()
	@IsDateString()
	end_date?: Date;

	@ApiProperty({ default: true, required: false })
	@IsOptional()
	@IsBoolean()
	active?: boolean;

	@ApiProperty({
		description: 'Año lectivo de la intensidad horaria semanal',
		required: false,
		example: 2026,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	year?: number;

	@ApiProperty({
		description: 'Intensidad horaria semanal (1-40 horas)',
		required: false,
		minimum: 1,
		maximum: 40,
	})
	@IsOptional()
	@IsInt()
	@Min(1)
	@Max(40)
	weeklyHours?: number;
}
