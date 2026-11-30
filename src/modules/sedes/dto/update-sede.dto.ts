import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
	IsBoolean,
	IsInt,
	IsNotEmpty,
	IsOptional,
	IsString,
	Matches,
} from 'class-validator';

export class UpdateSedeDto {
	@ApiProperty({ description: "Sede's name", required: false })
	@IsOptional()
	@IsString()
	@IsNotEmpty()
	readonly name: string;

	@ApiProperty({
		description: 'Código DANE de la sede (12 dígitos)',
		required: false,
	})
	@IsOptional()
	@IsString()
	@Matches(/^\d{12}$/, {
		message: 'El código DANE debe tener 12 dígitos',
	})
	readonly daneCode: string;

	@ApiProperty({ description: 'Institute id of the sede', required: false })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	readonly instituteId: number;

	@ApiProperty({
		description: 'Indicates if the sede is active or "deleted"',
		required: false,
	})
	@IsOptional()
	@IsBoolean()
	readonly exist: boolean;
}
