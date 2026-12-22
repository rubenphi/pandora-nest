import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { LessonsService } from './lessons.service';
import { LessonsController } from './lessons.controller';
import { Lesson } from './lesson.entity';
import { Course } from '../courses/course.entity';
import { Area } from '../areas/area.entity';
import { Institute } from '../institutes/institute.entity';
import { Period } from '../periods/period.entity';
import { ActivitiesModule } from '../activities/activities.module';
import { QuizzesModule } from '../quizzes/quizzes.module';
import { MaterialsModule } from '../materials/materials.module';
import { UsersModule } from '../users/users.module';
import { LessonItemsModule } from '../lesson-items/lesson-items.module';
import { Question } from '../questions/question.entity';
import { Option } from '../options/option.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { CourseAccessModule } from 'src/common/authorization/course-access.module';
import { Material } from '../materials/material.entity';
import { Activity } from '../activities/activity.entity';
import { Quiz } from '../quizzes/quiz.entity';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			Lesson,
			Course,
			Area,
			Institute,
			Period,
			Question,
			Option,
			UserToCourse,
			CourseAreaTeacher,
			Material,
			Activity,
			Quiz,
		]),
		ActivitiesModule,
		QuizzesModule,
		MaterialsModule,
		UsersModule,
		LessonItemsModule,
		CourseAccessModule,
	],
	providers: [LessonsService],
	controllers: [LessonsController],
	exports: [LessonsService, TypeOrmModule.forFeature([Lesson])],
})
export class LessonsModule {}
