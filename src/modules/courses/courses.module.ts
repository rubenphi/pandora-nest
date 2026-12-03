import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';
import { Area } from '../areas/area.entity';
import { Course } from './course.entity';
import { Institute } from '../institutes/institute.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { User } from '../users/user.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { CourseAreaTeacher } from './course-area-teacher.entity';
import { CourseArea } from './course-area.entity';
import { CourseAreaWeeklyHours } from './course-area-weekly-hours.entity';
import { Sede } from '../sedes/sede.entity';
import { CourseAccessModule } from 'src/common/authorization/course-access.module';
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			Course,
			Area,
			Institute,
			Sede,
			UserToGroup,
			UserToCourse,
			User,
			CourseAreaTeacher,
			CourseArea,
			CourseAreaWeeklyHours,
			EducationGradeLevel,
		]),
		CourseAccessModule,
	],
	controllers: [CoursesController],
	providers: [CoursesService],
})
export class CoursesModule {}
