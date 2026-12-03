import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEnum, IsOptional } from 'class-validator';
import { EnrollmentStatus } from '../userToCourse.entity';

export enum AssignmentType {
	COURSE = 'COURSE',
	GROUP = 'GROUP',
}

export class DeactivateUserAssignmentsDto {
	@ApiProperty({
		enum: AssignmentType,
		isArray: true,
		description:
			'Array of assignment types to deactivate (e.g., ["COURSE", "GROUP"])',
	})
	@IsArray()
	@IsEnum(AssignmentType, { each: true })
	readonly assignmentTypes: AssignmentType[];

	@ApiPropertyOptional({
		enum: EnrollmentStatus,
		description: 'Enrollment status reason when unlinking from a course',
	})
	@IsOptional()
	@IsEnum(EnrollmentStatus)
	readonly enrollmentStatus?: EnrollmentStatus;
}
