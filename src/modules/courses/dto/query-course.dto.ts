import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsString, IsBoolean, IsOptional, IsInt } from 'class-validator';

export class QueryCourseDto {
	@ApiProperty({
		description: 'Search curse using name',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly name?: string;
	@ApiProperty({
		description: 'Institute id of course',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly instituteId: number;
	@ApiProperty({
		description: 'Sede id of course',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly sedeId: number;
	@ApiProperty({
		description: 'Education grade level id',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly educationGradeLevelId?: number;
	@ApiProperty({
		description: 'Search course if exist or not',
		required: false,
	})
	@IsOptional()
	@Transform(({ value }) => {
		if (value === undefined || value === null || value === '') return undefined;
		return [true, 'enabled', 'true', 1, '1'].indexOf(value) > -1;
	})
	@IsBoolean()
	readonly exist: boolean;
}
