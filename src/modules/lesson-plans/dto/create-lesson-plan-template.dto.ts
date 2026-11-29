import { IsOptional, IsString, IsNumber, IsBoolean, IsObject } from 'class-validator';

export class CreateLessonPlanTemplateDto {
	@IsOptional()
	@IsString()
	title?: string;

	@IsOptional()
	@IsNumber()
	year?: number;

	@IsOptional()
	@IsBoolean()
	cloneFromActive?: boolean;

	@IsOptional()
	@IsObject()
	schema?: any;
}