import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
	IsString,
	IsBoolean,
	IsEmail,
	IsOptional,
	ValidateIf,
	IsNotEmpty,
	IsIn,
} from 'class-validator';
import {
	DOCUMENT_TYPE_VALUES,
	DEFAULT_DOCUMENT_TYPE,
} from 'src/common/vars/document-types';

export class CreateUserDto {
	@ApiProperty({
		description: 'Name of user',
	})
	@IsString()
	readonly name: string;
	@ApiProperty({
		description: 'Last name of user',
	})
	@IsString()
	readonly lastName: string;
	@ApiProperty({
		description: 'Email of user',
	})
	@IsNotEmpty()
	@ValidateIf((o) => o.email != '')
	@IsEmail()
	readonly email: string;
	@ApiProperty({
		description: 'Unique user code',
	})
	@Transform(({ value }) =>
		value !== undefined && value !== null ? String(value) : value,
	)
	@IsString()
	readonly code: string;
	@ApiProperty({
		description: 'Identity document number (defaults to the user code)',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly document?: string;
	@ApiProperty({
		description: 'Identity document type (#iTDoc select value)',
		required: false,
		enum: DOCUMENT_TYPE_VALUES,
		default: DEFAULT_DOCUMENT_TYPE,
	})
	@IsOptional()
	@IsIn(DOCUMENT_TYPE_VALUES)
	readonly documentType?: string;
	@ApiProperty({
		description: 'Telephone number of user',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly telephone?: string;
	@ApiProperty({
		description: 'Institute invitation of user',
	})
	@IsOptional()
	readonly instituteInvitation: string;
	@ApiProperty({
		description: 'Password of user',
	})
	@IsString()
	readonly password: string;
	@ApiProperty({
		description: 'Indicates if the question is active or "deleted"',
		required: false,
	})
	@IsOptional()
	@IsBoolean()
	readonly exist?: boolean;

	@ApiProperty({
		description: 'System role of the user',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly rol?: string;
}
