import { IsObject, IsOptional } from 'class-validator';

export class SaveLessonPlanDto {
	@IsObject()
	data: Record<string, any>;

	@IsOptional()
	teacherId?: number;
}