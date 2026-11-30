import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
	IsBoolean,
	IsInt,
	IsNotEmpty,
	IsString,
	Matches,
} from 'class-validator';

export class CreateSedeDto {
	@ApiProperty({ description: "Sede's name" })
	@IsString()
	@IsNotEmpty()
	readonly name: string;

	@ApiProperty({ description: 'Código DANE de la sede (12 dígitos)' })
	@IsString()
	@Matches(/^\d{12}$/, {
		message: 'El código DANE debe tener 12 dígitos',
	})
	readonly daneCode: string;

	@ApiProperty({ description: 'Institute id of the sede' })
	@Type(() => Number)
	@IsInt()
	readonly instituteId: number;

	@ApiProperty({
		description: 'Indicates if the sede is active or "deleted"',
	})
	@IsBoolean()
	readonly exist: boolean;
}
