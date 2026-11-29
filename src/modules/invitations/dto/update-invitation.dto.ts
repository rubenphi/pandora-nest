import { ApiProperty } from '@nestjs/swagger';
import {
	IsBoolean,
	IsIn,
	IsInt,
	IsISO8601,
	IsOptional,
	IsString,
} from 'class-validator';
import { INVITATION_SCOPES } from '../invitation-scopes';

export class UpdateInvitationDto {
	@ApiProperty({ description: 'Expiration date of invitation', required: false })
	@IsOptional()
	@IsISO8601()
	readonly expirationDate?: string;

	@ApiProperty({ description: 'Invitation code', required: false })
	@IsOptional()
	@IsString()
	readonly code?: string;

	@ApiProperty({ description: 'Institute id of invitation', required: false })
	@IsOptional()
	@IsInt()
	readonly instituteId?: number;

	@ApiProperty({ description: 'Indicates if the invitation is active or "deleted"', required: false })
	@IsOptional()
	@IsBoolean()
	readonly exist?: boolean;

	@ApiProperty({ description: 'Indicates if the invitation is valid', required: false })
	@IsOptional()
	@IsBoolean()
	readonly valid?: boolean;

	@ApiProperty({ description: 'Purpose of the authorization code', required: false, enum: INVITATION_SCOPES })
	@IsOptional()
	@IsIn(INVITATION_SCOPES)
	readonly scope?: string;

	@ApiProperty({ description: 'Optional target id', required: false })
	@IsOptional()
	@IsString()
	readonly targetId?: string;
}
