import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LessonPlanTemplate } from './lesson-plan-template.entity';
import { LessonPlan } from './lesson-plan.entity';
import { LessonPlansService } from './lesson-plans.service';
import { LessonPlansController } from './lesson-plans.controller';
import { Lesson } from '../lessons/lesson.entity';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			LessonPlanTemplate,
			LessonPlan,
			Lesson,
			Institute,
			User,
		]),
	],
	controllers: [LessonPlansController],
	providers: [LessonPlansService],
	exports: [LessonPlansService, TypeOrmModule.forFeature([LessonPlanTemplate, LessonPlan])],
})
export class LessonPlansModule {}