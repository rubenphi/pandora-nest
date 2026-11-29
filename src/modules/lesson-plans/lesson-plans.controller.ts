import {
	Controller,
	Get,
	Post,
	Param,
	Query,
	Body,
} from '@nestjs/common';
import { LessonPlansService } from './lesson-plans.service';
import { CreateLessonPlanTemplateDto } from './dto/create-lesson-plan-template.dto';
import { SaveLessonPlanDto } from './dto/save-lesson-plan.dto';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Auth, User } from 'src/common/decorators';
import { Roles, Role } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';

@ApiTags('Lesson Plans')
@Controller('lesson-plans')
export class LessonPlansController {
	constructor(private readonly service: LessonPlansService) {}

	private inst(user: UserEntity, q?: string) {
		if (q) return +q;
		return user?.institute?.id;
	}

	@Auth()
	@Get('templates/active')
	@ApiOperation({ summary: 'Get active lesson plan template' })
	getActive(
		@Query('year') year: string,
		@Query('instituteId') instituteId: string,
		@User() user: UserEntity,
	) {
		return this.service.getActiveTemplate(
			this.inst(user, instituteId),
			year ? +year : undefined,
		);
	}

	@Auth()
	@Get('templates/history')
	@ApiOperation({ summary: 'Get lesson plan template history' })
	getHistory(
		@Query('instituteId') instituteId: string,
		@User() user: UserEntity,
	) {
		return this.service.getTemplateHistory(this.inst(user, instituteId));
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post('templates')
	@ApiOperation({ summary: 'Create or clone a lesson plan template version' })
	@ApiBearerAuth()
	createTemplate(
		@Body() dto: CreateLessonPlanTemplateDto,
		@Query('instituteId') instituteId: string,
		@User() user: UserEntity,
	) {
		return this.service.createOrCloneTemplate(
			dto,
			this.inst(user, instituteId),
			user?.id,
		);
	}

	@Auth()
	@Get('lesson/:lessonId')
	@ApiOperation({ summary: 'Get lesson plan for a lesson' })
	getByLesson(@Param('lessonId') lessonId: string) {
		return this.service.getPlanByLesson(+lessonId);
	}

	@Auth()
	@Post('lesson/:lessonId')
	@ApiOperation({ summary: 'Save lesson plan for a lesson' })
	saveByLesson(
		@Param('lessonId') lessonId: string,
		@Body() dto: SaveLessonPlanDto,
		@User() user: UserEntity,
	) {
		return this.service.savePlan(+lessonId, dto.data, dto.teacherId || user?.id);
	}
}