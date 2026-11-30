import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsString, IsBoolean, IsInt } from 'class-validator';

export class CreateCourseDto {
	@ApiProperty({
		description: 'Name of course',
	})
	@IsString()
	readonly name: string;
	@ApiProperty({
		description: 'Institute id of course',
	})
	@IsInt()
	readonly instituteId: number;
	@ApiProperty({
		description: 'Sede id of course',
	})
	@Type(() => Number)
	@IsInt()
	readonly sedeId: number;
	@ApiProperty({
		description: 'Indicates if the course is active or "deleted"',
	})
	@IsBoolean()
	readonly exist: boolean;
}
