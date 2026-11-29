import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601 } from 'class-validator';

export class SetPeriodDeadlineDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	instituteId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	periodId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty()
	@IsISO8601()
	deadlineAt: string;
}
