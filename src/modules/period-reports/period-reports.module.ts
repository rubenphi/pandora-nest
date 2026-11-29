import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PeriodReportsController } from './period-reports.controller';
import { PeriodReportsService } from './period-reports.service';
import { PeriodDeadline } from './entities/period-deadline.entity';
import { PeriodReportSheet } from './entities/period-report-sheet.entity';
import { PeriodReportSheetStudent } from './entities/period-report-sheet-student.entity';
import { PeriodOfficialReport } from './entities/period-official-report.entity';
import { PeriodReportAudit } from './entities/period-report-audit.entity';
import { PeriodReportUnlockGrant } from './entities/period-report-unlock-grant.entity';
import { Course } from '../courses/course.entity';
import { Period } from '../periods/period.entity';
import { Institute } from '../institutes/institute.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { Area } from '../areas/area.entity';
import { GradesModule } from '../grades/grades.module';
import { InvitationsModule } from '../invitations/invitations.module';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			PeriodDeadline,
			PeriodReportSheet,
			PeriodReportSheetStudent,
			PeriodOfficialReport,
			PeriodReportAudit,
			PeriodReportUnlockGrant,
			Course,
			Period,
			Institute,
			UserToCourse,
			CourseAreaTeacher,
			Area,
		]),
		forwardRef(() => GradesModule),
		InvitationsModule,
	],
	controllers: [PeriodReportsController],
	providers: [PeriodReportsService],
	exports: [PeriodReportsService],
})
export class PeriodReportsModule {}
