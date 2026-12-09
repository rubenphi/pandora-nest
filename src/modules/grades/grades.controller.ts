import {
	Controller,
	Get,
	Post,
	Body,
	Patch,
	Param,
	Delete,
	Query,
} from '@nestjs/common';
import { GradesService } from './grades.service';
import { resolveUserInstituteId } from '../../common/utils/tenant.util';
import { CreateGradeDto } from './dto/create-grade.dto';
import { UpdateGradeDto } from './dto/update-grade.dto';
import { QueryGradeDto } from './dto/query-grade.dto';
import { Grade } from './grade.entity';
import { Auth, User } from 'src/common/decorators';
import { User as UserEntity } from '../users/user.entity';

@Controller('grades')
export class GradesController {
	constructor(private readonly gradesService: GradesService) {}

	@Auth()
	@Post()
	create(
		@Body() createGradeDto: CreateGradeDto,
		@User() user: UserEntity,
	): Promise<Grade | Grade[]> {
		return this.gradesService.create(createGradeDto, user);
	}

	@Auth()
	@Get()
	findAll(@Query() queryGrades: QueryGradeDto): Promise<Grade[]> {
		return this.gradesService.findAll(queryGrades);
	}

	@Auth()
	@Get('stats/count-by-year')
	countGradesByYear(
		@Query('instituteId') instituteId: number,
		@Query('year') year: number,
		@User() user: UserEntity,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return this.gradesService.countGradesByYear(validInstId, Number(year));
	}

	@Auth()
	@Get('averages')
	getStudentAverages(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@Query('areaId') areaId?: number,
	) {
		return this.gradesService.getStudentAverages(
			Number(courseId),
			Number(periodId),
			Number(year),
			areaId ? Number(areaId) : undefined,
		);
	}

	@Auth()
	@Get('audit')
	getCourseAudit(
		@Query('courseId') courseId: number,
		@Query('periodId') periodId: number,
		@Query('year') year: number,
		@Query('areaId') areaId?: number,
	) {
		return this.gradesService.getCourseAudit(
			Number(courseId),
			Number(periodId),
			Number(year),
			areaId ? Number(areaId) : undefined,
		);
	}

	@Auth()
	@Get(':id')
	findOne(@Param('id') id: string): Promise<Grade> {
		return this.gradesService.findOne(+id);
	}

	@Auth()
	@Patch(':id')
	update(
		@Param('id') id: string,
		@Body() updateGradeDto: UpdateGradeDto,
		@User() user: UserEntity,
	): Promise<Grade> {
		return this.gradesService.update(+id, updateGradeDto, user);
	}

	@Auth()
	@Delete(':id')
	remove(@Param('id') id: string, @User() user: UserEntity): Promise<void> {
		return this.gradesService.remove(+id, user);
	}
}
