import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EducationLevel } from './education-level.entity';
import { EducationGradeLevel } from './education-grade-level.entity';

@Injectable()
export class EducationLevelsService {
	constructor(
		@InjectRepository(EducationLevel)
		private readonly educationLevelRepository: Repository<EducationLevel>,
		@InjectRepository(EducationGradeLevel)
		private readonly educationGradeLevelRepository: Repository<EducationGradeLevel>,
	) {}

	async getLevels(): Promise<EducationLevel[]> {
		return this.educationLevelRepository.find({
			where: { exist: true },
			relations: ['gradeLevels'],
			order: { order: 'ASC', gradeLevels: { order: 'ASC' } },
		});
	}

	async getGradeLevels(): Promise<EducationGradeLevel[]> {
		return this.educationGradeLevelRepository.find({
			where: { exist: true },
			relations: ['educationLevel'],
			order: { order: 'ASC' },
		});
	}

	async getGradeLevelById(id: number): Promise<EducationGradeLevel | null> {
		return this.educationGradeLevelRepository.findOne({
			where: { id, exist: true },
			relations: ['educationLevel'],
		});
	}
}
