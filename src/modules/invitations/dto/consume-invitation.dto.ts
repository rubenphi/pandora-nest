import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { INVITATION_SCOPES } from '../invitation-scopes';

/** Cuerpo compartido por `/invitations/consume` y `/invitations/check`. */
export class ConsumeInvitationDto {
	@ApiProperty({ description: 'Authorization code' })
	@IsString()
	@IsNotEmpty()
	readonly code: string;

	@ApiProperty({ description: 'Expected scope of the code', enum: INVITATION_SCOPES })
	@IsIn(INVITATION_SCOPES)
	readonly scope: string;

	@ApiProperty({ description: 'Institute that consumes the code', required: false })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly instituteId?: number;

	@ApiProperty({ description: 'Optional target id', required: false })
	@IsOptional()
	@IsString()
	readonly targetId?: string;
}
