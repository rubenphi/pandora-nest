import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EducationLevel } from './education-level.entity';
import { EducationGradeLevel } from './education-grade-level.entity';
import { EducationLevelsService } from './education-levels.service';
import { EducationLevelsController } from './education-levels.controller';

@Module({
	imports: [TypeOrmModule.forFeature([EducationLevel, EducationGradeLevel])],
	controllers: [EducationLevelsController],
	providers: [EducationLevelsService],
	exports: [EducationLevelsService, TypeOrmModule],
})
export class EducationLevelsModule {}
