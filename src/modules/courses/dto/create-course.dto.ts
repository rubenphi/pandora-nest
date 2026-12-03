import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsString, IsBoolean, IsInt, IsOptional } from 'class-validator';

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
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly sedeId?: number;
	@ApiProperty({
		description: 'Education grade level id (grado académico)',
	})
	@Type(() => Number)
	@IsInt()
	readonly educationGradeLevelId: number;
	@ApiProperty({
		description: 'Indicates if the course is active or "deleted"',
	})
	@IsBoolean()
	readonly exist: boolean;
}
