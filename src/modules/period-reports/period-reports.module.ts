import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PeriodReportsController } from './period-reports.controller';
import { PeriodReportsService } from './period-reports.service';
import { PeriodDeadline } from './entities/period-deadline.entity';
import { PeriodReportSheet } from './entities/period-report-sheet.entity';
import { PeriodReportSheetStudent } from './entities/period-report-sheet-student.entity';
import { PeriodOfficialReport } from './entities/period-official-report.entity';
import { PeriodReportAudit } from './entities/period-report-audit.entity';
import { PeriodReportUnlockGrant } from './entities/period-report-unlock-grant.entity';
import { ReportCodeBank } from './entities/report-code-bank.entity';
import { Course } from '../courses/course.entity';
import { Period } from '../periods/period.entity';
import { Institute } from '../institutes/institute.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { UserGuardian } from '../users/user-guardian.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { CourseAreaWeeklyHours } from '../courses/course-area-weekly-hours.entity';
import { Area } from '../areas/area.entity';
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';
import { GradesModule } from '../grades/grades.module';
import { InvitationsModule } from '../invitations/invitations.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { InstitutesModule } from '../institutes/institutes.module';

@Module({
	imports: [
		forwardRef(() => AttendanceModule),
		forwardRef(() => InstitutesModule),
		TypeOrmModule.forFeature([
			PeriodDeadline,
			PeriodReportSheet,
			PeriodReportSheetStudent,
			PeriodOfficialReport,
			PeriodReportAudit,
			PeriodReportUnlockGrant,
			ReportCodeBank,
			Course,
			Period,
			Institute,
			UserToCourse,
			UserGuardian,
			CourseAreaTeacher,
			CourseAreaWeeklyHours,
			Area,
			EducationGradeLevel,
		]),
		forwardRef(() => GradesModule),
		InvitationsModule,
	],
	controllers: [PeriodReportsController],
	providers: [PeriodReportsService],
	exports: [PeriodReportsService],
})
export class PeriodReportsModule {}
