import {
	IsBoolean,
	IsEnum,
	IsNotEmpty,
	IsNumber,
	IsOptional,
	IsString,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateActivityDto {
	@ApiProperty()
	@IsNotEmpty()
	@IsString()
	title: string;

	@ApiProperty({ required: false })
	@IsOptional()
	@IsString()
	instructions?: string;

	@ApiProperty()
	@IsNotEmpty()
	@IsNumber()
	lessonId: number;

	@ApiProperty({ required: false })
	@IsOptional()
	@IsNumber()
	instituteId?: number;

	@IsOptional()
	@IsEnum(['knowledge', 'execution', 'behavior'], { each: true })
	classifications?: ('knowledge' | 'execution' | 'behavior')[];

	@ApiProperty({ enum: ['group', 'individual'], required: false, default: 'individual' })
	@IsOptional()
	@IsEnum(['group', 'individual'])
	activityType?: 'group' | 'individual';

	@ApiProperty({ required: false, default: false })
	@IsOptional()
	@IsBoolean()
	isClosed?: boolean;
}
