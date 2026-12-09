import {
	Body,
	Controller,
	Get,
	Param,
	ParseIntPipe,
	Post,
	Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AttendanceService } from './attendance.service';
import {
	QueryAttendanceDto,
	SaveAttendanceSessionDto,
} from './dto/attendance.dto';
import { Auth, User } from 'src/common/decorators';
import { Roles, Role } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';

@ApiTags('attendance')
@Controller('attendance')
export class AttendanceController {
	constructor(private readonly attendanceService: AttendanceService) {}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Get('sessions')
	@ApiOperation({ summary: 'Listar o consultar sesiones de asistencia' })
	findSessions(
		@Query() query: QueryAttendanceDto,
		@User() user: UserEntity,
	) {
		return this.attendanceService.findSessions(query, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Get('summary')
	@ApiOperation({
		summary: 'Resumen de asistencia por clase para informes por periodo',
	})
	getPeriodSummary(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
	) {
		return this.attendanceService.getPeriodSummary(
			Number(courseId),
			Number(periodId),
			Number(year),
			user,
		);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Get('monthly-sheet')
	@ApiOperation({
		summary: 'Planilla mensual de inasistencias por curso, mes y área opcional',
	})
	getMonthlySheet(
		@Query('courseId') courseId: number,
		@Query('year') year: number,
		@Query('month') month: number,
		@Query('areaId') areaId: number | undefined,
		@User() user: UserEntity,
	) {
		return this.attendanceService.getMonthlySheet(
			Number(courseId),
			Number(year),
			Number(month),
			areaId ? Number(areaId) : undefined,
			user,
		);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Get('sessions/:id')
	@ApiOperation({ summary: 'Obtener una sesión de asistencia por ID' })
	findOne(@Param('id', ParseIntPipe) id: number) {
		return this.attendanceService.findOne(id);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('sessions')
	@ApiOperation({
		summary: 'Guardar o actualizar una sesión de asistencia y sus registros',
	})
	saveSession(
		@Body() dto: SaveAttendanceSessionDto,
		@User() user: UserEntity,
	) {
		return this.attendanceService.saveSession(dto, user);
	}
}
