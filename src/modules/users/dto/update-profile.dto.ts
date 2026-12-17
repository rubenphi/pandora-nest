import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class UpdateProfileDto {
	@ApiProperty({ description: 'Name of user', required: false })
	@IsOptional()
	@IsString()
	readonly name?: string;

	@ApiProperty({ description: 'Last name of user', required: false })
	@IsOptional()
	@IsString()
	readonly lastName?: string;

	@ApiProperty({ description: 'Email of user', required: false })
	@IsOptional()
	@IsEmail()
	readonly email?: string;

	@ApiProperty({ description: 'Telephone number of user', required: false })
	@IsOptional()
	@IsString()
	readonly telephone?: string;

	@ApiProperty({ description: 'New password of user', required: false })
	@IsOptional()
	@IsString()
	@MinLength(4)
	readonly password?: string;
}

export class ChangePasswordDto {
	@ApiProperty({ description: 'Current password of user' })
	@IsString()
	readonly currentPassword: string;

	@ApiProperty({ description: 'New password of user' })
	@IsString()
	@MinLength(4)
	readonly newPassword: string;
}
