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

export class CreateInvitationDto {
	@ApiProperty({ description: 'Expiration date of invitation' })
	@IsISO8601()
	readonly expirationDate: string;

	@ApiProperty({ description: 'Institute id of invitation' })
	@IsInt()
	readonly instituteId: number;

	@ApiProperty({ description: 'Indicates if the invitation is active or "deleted"' })
	@IsBoolean()
	readonly exist: boolean;

	@ApiProperty({ description: 'Indicates if the invitation is valid' })
	@IsBoolean()
	readonly valid: boolean;

	@ApiProperty({ description: 'Purpose of the authorization code', enum: INVITATION_SCOPES })
	@IsIn(INVITATION_SCOPES)
	readonly scope: string;

	@ApiProperty({ description: 'Optional target id (quiz, activity, group, observation)', required: false })
	@IsOptional()
	@IsString()
	readonly targetId?: string;
}
