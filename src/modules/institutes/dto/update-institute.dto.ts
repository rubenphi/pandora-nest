import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsBoolean, IsOptional } from 'class-validator';

export class UpdateInstituteDto {
	@ApiProperty({
		description: 'Institute´s name',
		required: false,
	})
	@IsOptional()
	readonly name?: string;

	@ApiProperty({
		description: 'Owner Id',
		required: false,
	})
	@IsOptional()
	readonly ownerId?: number;

	@ApiProperty({
		description: 'Indicates if the institute is active or "deleted"',
		required: false,
	})
	@IsOptional()
	@IsBoolean()
	readonly exist?: boolean;

	@ApiProperty({
		description: 'Academic evaluation and grading configuration',
		required: false,
	})
	@IsOptional()
	readonly academicConfig?: any;
}
