import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';

export class QuerySedeDto {
	@ApiProperty({ description: 'Search sede using name', required: false })
	@IsOptional()
	@IsString()
	readonly name?: string;

	@ApiProperty({ description: 'Search sede using DANE code', required: false })
	@IsOptional()
	@IsString()
	readonly daneCode?: string;

	@ApiProperty({ description: 'Institute id of the sede', required: false })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly instituteId: number;

	@ApiProperty({ description: 'Search sede if exist or not', required: false })
	@IsOptional()
	@Transform(({ value }) => {
		if (value === undefined || value === null || value === '') return undefined;
		return [true, 'enabled', 'true', 1, '1'].indexOf(value) > -1;
	})
	@IsBoolean()
	readonly exist: boolean;
}
