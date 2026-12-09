import {
	Body,
	Controller,
	Get,
	Param,
	Patch,
	Post,
	Query,
	Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { createReadStream } from 'fs';
import { Auth, User } from 'src/common/decorators';
import { Role, Roles } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';
import { PeriodReportsService } from './period-reports.service';
import { SetPeriodDeadlineDto } from './dto/set-period-deadline.dto';
import { SubmitPeriodReportSheetDto } from './dto/submit-period-report-sheet.dto';
import { GeneratePeriodReportsDto } from './dto/generate-period-reports.dto';
import { UnlockPeriodReportsDto } from './dto/unlock-period-reports.dto';
import { UpdateSheetStudentDto } from './dto/update-sheet-student.dto';
import { AnnualReportQueryDto } from './dto/annual-report-query.dto';
import { PeriodSummaryQueryDto } from './dto/period-summary-query.dto';
import { SabanaQueryDto } from './dto/sabana-query.dto';
import { RankingsQueryDto } from './dto/rankings-query.dto';
import { UpdateEnrollmentStatusDto } from './dto/update-enrollment-status.dto';

@ApiTags('Period Reports')
@Controller('period-reports')
export class PeriodReportsController {
	constructor(private readonly service: PeriodReportsService) {}

	@Auth()
	@Get('deadlines')
	getDeadlines(
		@Query('instituteId') instituteId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
	) {
		return this.service.getDeadlines(Number(instituteId), Number(year), user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post('deadlines')
	setDeadline(@Body() dto: SetPeriodDeadlineDto, @User() user: UserEntity) {
		return this.service.setDeadline(dto, user);
	}

	@Auth()
	@Get('status')
	getStatus(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@Query('areaId') areaId: number,
		@User() user: UserEntity,
	) {
		return this.service.getStatus(Number(courseId), Number(periodId), Number(year), user, areaId ? Number(areaId) : undefined);
	}

	@Auth()
	@Get('reports')
	listReports(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
	) {
		return this.service.listReports(Number(courseId), Number(periodId), Number(year), user);
	}

	@Roles(Role.Guardian, Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Get('guardian/reports')
	listGuardianReports(
		@Query('studentId') studentId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
	) {
		return this.service.listGuardianReports(
			user,
			studentId ? Number(studentId) : undefined,
			year ? Number(year) : undefined,
		);
	}

	@Auth()
	@Get('annual')
	getAnnualReport(@Query() dto: AnnualReportQueryDto, @User() user: UserEntity) {
		return this.service.getAnnualReport(dto, user);
	}

	@Auth()
	@Get('period-summary')
	getPeriodSummary(@Query() dto: PeriodSummaryQueryDto, @User() user: UserEntity) {
		return this.service.getPeriodSummaryReport(dto, user);
	}

	@Auth()
	@Get('sabana')
	getSabana(@Query() dto: SabanaQueryDto, @User() user: UserEntity) {
		return this.service.getSabanaReport(dto, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Get('rankings')
	getRankings(@Query() dto: RankingsQueryDto, @User() user: UserEntity) {
		return this.service.getRankingsReport(dto, user);
	}

	@Auth()
	@Get('download-all')
	async downloadAll(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
		@Res() res: Response,
	) {
		const { buffer, fileName } = await this.service.downloadAllPeriodReports(
			Number(courseId),
			Number(periodId),
			Number(year),
			user,
		);
		res.set({
			'Content-Type': 'application/pdf',
			'Content-Disposition': `attachment; filename="${fileName}"`,
		});
		res.send(buffer);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Patch('enrollment-status')
	updateEnrollmentStatus(@Body() dto: UpdateEnrollmentStatusDto, @User() user: UserEntity) {
		return this.service.updateEnrollmentStatus(dto, user);
	}

	@Auth()
	@Post('sheet/submit')
	submitSheet(@Body() dto: SubmitPeriodReportSheetDto, @User() user: UserEntity) {
		return this.service.submitSheet(dto, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Patch('sheet/:sheetId/student/:studentId')
	updateSheetStudent(
		@Param('sheetId') sheetId: number,
		@Param('studentId') studentId: number,
		@Body() dto: UpdateSheetStudentDto,
		@User() user: UserEntity,
	) {
		return this.service.updateSheetStudent(Number(sheetId), Number(studentId), dto, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post('generate')
	generate(@Body() dto: GeneratePeriodReportsDto, @User() user: UserEntity) {
		return this.service.generateReports(dto, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post('finalize')
	finalizeDue(@Body() dto: GeneratePeriodReportsDto, @User() user: UserEntity) {
		return this.service.finalizeDueReports(dto, user);
	}

	@Auth()
	@Post('unlock')
	unlock(@Body() dto: UnlockPeriodReportsDto, @User() user: UserEntity) {
		return this.service.unlock(dto, user);
	}

	@Auth()
	@Get('code-banks')
	getCodeBanks(@Query() query: any, @User() user: UserEntity) {
		return this.service.getReportCodeBanks(user, {
			instituteId: Number(query.instituteId),
			year: Number(query.year),
			type: query.type,
			areaId: query.areaId ? Number(query.areaId) : undefined,
			educationGradeLevelId: query.educationGradeLevelId ? Number(query.educationGradeLevelId) : undefined,
		});
	}

	@Auth()
	@Post('code-banks')
	upsertCodeBank(@Body() dto: any, @User() user: UserEntity) {
		return this.service.upsertReportCodeBank(user, dto);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post('code-banks/close')
	closeCodeBank(@Body() dto: any, @User() user: UserEntity) {
		return this.service.closeReportCodeBank(user, dto);
	}

	@Auth()
	@Post('code-banks/copy')
	copyCodeBank(@Body() dto: any, @User() user: UserEntity) {
		return this.service.copyReportCodeBank(user, dto);
	}

	@Auth()
	@Get('sheet/:sheetId/personal-codes')
	getSheetPersonalCodes(@Param('sheetId') sheetId: number, @User() user: UserEntity) {
		return this.service.getSheetPersonalCodes(user, Number(sheetId));
	}

	@Auth()
	@Patch('sheet/:sheetId/personal-codes')
	saveSheetPersonalCodes(@Param('sheetId') sheetId: number, @Body() dto: any, @User() user: UserEntity) {
		return this.service.saveSheetPersonalCodes(user, Number(sheetId), dto);
	}

	@Auth()
	@Get(':id/download')
	async download(@Param('id') id: number, @User() user: UserEntity, @Res() res: Response) {
		const { abs, fileName } = await this.service.getReportFile(Number(id), user);
		res.set({
			'Content-Type': 'application/pdf',
			'Content-Disposition': `attachment; filename="${fileName}"`,
		});
		createReadStream(abs).pipe(res);
	}

	@Auth()
	@Get(':id/view')
	async view(@Param('id') id: number, @User() user: UserEntity, @Res() res: Response) {
		const { abs, fileName } = await this.service.getReportFile(Number(id), user);
		res.set({
			'Content-Type': 'application/pdf',
			'Content-Disposition': `inline; filename="${fileName}"`,
		});
		createReadStream(abs).pipe(res);
	}
}
