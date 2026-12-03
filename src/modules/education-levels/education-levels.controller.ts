import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Auth } from 'src/common/decorators';
import { EducationLevelsService } from './education-levels.service';
import { EducationLevel } from './education-level.entity';
import { EducationGradeLevel } from './education-grade-level.entity';

@ApiTags('Education Levels Routes')
@Controller('education-levels')
export class EducationLevelsController {
	constructor(private readonly educationLevelsService: EducationLevelsService) {}

	@Auth()
	@Get()
	@ApiOperation({ summary: 'Get education levels with grade levels' })
	@ApiResponse({ status: 200, description: 'Return education levels.' })
	getLevels(): Promise<EducationLevel[]> {
		return this.educationLevelsService.getLevels();
	}

	@Auth()
	@Get('grade-levels')
	@ApiOperation({ summary: 'Get education grade levels' })
	@ApiResponse({ status: 200, description: 'Return education grade levels.' })
	getGradeLevels(): Promise<EducationGradeLevel[]> {
		return this.educationLevelsService.getGradeLevels();
	}
}
