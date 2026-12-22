import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { Auth } from 'src/common/decorators';
import { Role, Roles } from '../auth/roles.decorator';
import { AiService } from './ai.service';

@Controller('api/ai')
@Auth()
@Roles(Role.Admin, Role.SuperAdmin, Role.Director, Role.Coordinator, Role.Teacher)
export class AiController {
	constructor(private readonly aiService: AiService) {}

	private getInstituteId(req: any): number {
		return (
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1
		);
	}

	@Get('status')
	getStatus(@Req() req: any) {
		return this.aiService.getStatus(this.getInstituteId(req));
	}

	@Post('material-text')
	generateMaterialText(
		@Req() req: any,
		@Body()
		body: {
			type: string;
			topic: string;
			title?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			extraInstructions?: string;
		},
	) {
		return this.aiService.generateMaterialText(this.getInstituteId(req), body);
	}

	@Post('generate-image')
	generateImage(
		@Req() req: any,
		@Body() body: { prompt: string; context?: string },
	) {
		return this.aiService.generateImage(this.getInstituteId(req), body);
	}

	@Post('activity-instructions')
	generateActivityInstructions(
		@Req() req: any,
		@Body()
		body: {
			title?: string;
			topic: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			existingInstructions?: string;
			mode?: 'generate' | 'improve';
		},
	) {
		return this.aiService.generateActivityInstructions(
			this.getInstituteId(req),
			body,
		);
	}

	@Post('import-criteria')
	generateCriteriaJson(
		@Req() req: any,
		@Body()
		body: {
			topic: string;
			criteriaCount?: number;
			totalScore?: number;
			classifications?: string[];
			activityInstructions?: string;
			lessonTopic?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			extraInstructions?: string;
		},
	) {
		return this.aiService.generateCriteriaJson(this.getInstituteId(req), body);
	}

	@Post('import-questions')
	generateQuestionsJson(
		@Req() req: any,
		@Body()
		body: {
			topic: string;
			count?: number;
			questionType?: string;
			gradeLevel?: string;
			example?: string;
			extraInstructions?: string;
		},
	) {
		return this.aiService.generateQuestionsJson(this.getInstituteId(req), body);
	}

	@Post('lesson-plan')
	generateLessonPlan(
		@Req() req: any,
		@Body()
		body: {
			lessonTopic?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			duration?: string;
			extraInstructions?: string;
			example?: string;
			fields: Array<{
				id: string;
				label: string;
				type?: string;
				required?: boolean;
				description?: string;
				sectionTitle?: string;
				isObservation?: boolean;
			}>;
		},
	) {
		return this.aiService.generateLessonPlan(this.getInstituteId(req), body);
	}
}
