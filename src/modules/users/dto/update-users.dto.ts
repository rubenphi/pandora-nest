import { ApiProperty } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
	IsString,
	IsBoolean,
	IsEmail,
	IsOptional,
	IsInt,
	IsIn,
} from 'class-validator';
import { DOCUMENT_TYPE_VALUES } from 'src/common/vars/document-types';

export class UpdateUserDto {
	@ApiProperty({
		description: 'Name of user',
	})
	@IsOptional()
	@IsString()
	readonly name: string;
	@ApiProperty({
		description: 'Last name of user',
	})
	@IsOptional()
	@IsString()
	readonly lastName: string;
	@ApiProperty({
		description: 'Email of user',
	})
	@IsOptional()
	@IsEmail()
	readonly email: string;
	@ApiProperty({
		description: 'Unique user code',
	})
	@IsOptional()
	@Transform(({ value }) =>
		value !== undefined && value !== null ? String(value) : value,
	)
	@IsString()
	readonly code: string;
	@ApiProperty({
		description: 'Identity document number',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly document?: string;
	@ApiProperty({
		description: 'Identity document type (#iTDoc select value)',
		required: false,
		enum: DOCUMENT_TYPE_VALUES,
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
		description: 'Rol of user',
	})
	@IsOptional()
	@IsString()
	readonly rol: string;
	@ApiProperty({
		description: 'Institute invitation',
	})
	@IsOptional()
	@IsString()
	readonly instituteInvitation?: string;
	@ApiProperty({
		description: 'Password of user',
	})
	@IsOptional()
	@IsString()
	readonly password: string;
	@ApiProperty({
		description: 'Indicates if the question is active or "deleted"',
	})
	@IsOptional()
	@IsBoolean()
	readonly exist: boolean;
}
