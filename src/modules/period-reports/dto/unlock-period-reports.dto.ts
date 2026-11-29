import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsString } from 'class-validator';

export class UnlockPeriodReportsDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	courseId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	periodId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty()
	@IsString()
	code: string;
}
