import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';

export class GeneratePeriodReportsDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	courseId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	periodId: number;

	@ApiProperty({ required: false, description: 'If omitted, checks/generates considering all course areas' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	areaId?: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty({ required: false })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	studentId?: number;

	@ApiProperty({ required: false })
	@IsOptional()
	@IsString()
	authCode?: string;

	@ApiProperty({ required: false, description: 'Allow generation when some subject snapshots are missing' })
	@IsOptional()
	@IsBoolean()
	allowMissingSnapshots?: boolean;

	@ApiProperty({ required: false, description: 'Mark this generation as a regeneration after a correction' })
	@IsOptional()
	@IsBoolean()
	regenerate?: boolean;

	@ApiProperty({ required: false, description: 'Origin of the regeneration, used in audit detail' })
	@IsOptional()
	@IsString()
	reason?: string;
}
