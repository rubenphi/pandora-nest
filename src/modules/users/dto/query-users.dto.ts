import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
	IsString,
	IsEmail,
	IsBoolean,
	IsOptional,
	IsInt,
	IsArray,
	IsEnum,
	IsIn,
} from 'class-validator';
import { Role } from 'src/modules/auth/roles.decorator';
import { DOCUMENT_TYPE_VALUES } from 'src/common/vars/document-types';

export class QueryUserDto {
	@ApiProperty({
		description: 'Search user user by name',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly name?: string;
	@ApiProperty({
		description: 'Search user user by last name',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly lastName?: string;
	@ApiProperty({
		description: 'Search user user by email',
		required: false,
	})
	@IsOptional()
	@IsEmail()
	readonly email?: string;
	@ApiProperty({
		description: 'Search user by code(s)',
		required: false,
		type: [String],
	})
	@IsOptional()
	@IsArray()
	@IsString({ each: true })
	@Transform(({ value }) => {
		if (typeof value === 'string') {
			return value.split(',');
		}
		return value;
	})
	readonly code?: string[];
	@ApiProperty({
		description: 'Search user by identity document number',
		required: false,
	})
	@IsOptional()
	@IsString()
	readonly document?: string;
	@ApiProperty({
		description: 'Identity document types',
		required: false,
		type: [String],
	})
	@IsOptional()
	@IsArray()
	@IsIn(DOCUMENT_TYPE_VALUES, { each: true })
	@Transform(({ value }) => {
		if (typeof value === 'string') {
			return value.split(',');
		}
		return value;
	})
	readonly documentType?: string[];
	@ApiProperty({
		description: 'Roles of user',
		required: false,
		type: [String],
		enum: Role,
	})
	@IsOptional()
	@IsArray()
	@IsEnum(Role, { each: true })
	@Transform(({ value }) => {
		if (typeof value === 'string') {
			return value.split(',');
		}
		return value;
	})
	readonly rol?: Role[];
	@ApiProperty({
		description: 'Institute id of user',
		required: false,
	})
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly instituteId: number;
	@ApiProperty({
		description: 'Search the user if exist or not',
		required: false,
	})
	@IsOptional()
	@Transform(({ value }) => {
		return [true, 'enabled', 'true'].indexOf(value) > -1;
	})
	@IsBoolean()
	readonly exist?: boolean;
}
