import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional } from 'class-validator';

export class QueryCourseAreaDto {
	@ApiProperty({
		description: 'Search area id',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly areaId?: number;

	@ApiProperty({
		description: 'Search area if exist or not',
		required: false,
	})
	@IsOptional()
	@Transform(({ value }) => {
		if (value === undefined || value === null || value === '') return undefined;
		return [true, 'enabled', 'true', 1, '1'].indexOf(value) > -1;
	})
	@IsBoolean()
	readonly active?: boolean;

	@ApiProperty({
		description: 'Filter areas effective for a given year',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly year?: number;
}
