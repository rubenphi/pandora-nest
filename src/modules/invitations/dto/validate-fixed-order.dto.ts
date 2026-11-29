import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class ValidateFixedOrderDto {
	@ApiProperty({ description: 'Derived grant id returned when the code was consumed' })
	@IsString()
	@IsNotEmpty()
	readonly grantId: string;

	@ApiProperty({ description: 'Quiz id associated with the grant' })
	@IsString()
	@IsNotEmpty()
	readonly quizId: string;
}
