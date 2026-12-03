import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt } from 'class-validator';
import { EnrollmentStatus } from '../../users/userToCourse.entity';

export class UpdateEnrollmentStatusDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	courseId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	studentId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty({ enum: EnrollmentStatus })
	@IsEnum(EnrollmentStatus)
	status: EnrollmentStatus;
}
