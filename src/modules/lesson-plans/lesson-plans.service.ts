import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LessonPlanTemplate } from './lesson-plan-template.entity';
import { LessonPlan } from './lesson-plan.entity';
import { Lesson } from '../lessons/lesson.entity';
import { User } from '../users/user.entity';
import { Institute } from '../institutes/institute.entity';
import { CreateLessonPlanTemplateDto } from './dto/create-lesson-plan-template.dto';
import { SaveLessonPlanDto } from './dto/save-lesson-plan.dto';

@Injectable()
export class LessonPlansService {
	constructor(
		@InjectRepository(LessonPlanTemplate)
		private readonly templateRepository: Repository<LessonPlanTemplate>,
		@InjectRepository(LessonPlan)
		private readonly planRepository: Repository<LessonPlan>,
		@InjectRepository(Lesson)
		private readonly lessonRepository: Repository<Lesson>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
	) {}

	private defaultSchema() {
		return {
			sections: [
				{
					id: 'sec_inicio',
					title: 'Inicio / Motivación',
					description: 'Momento inicial de la clase',
					order: 1,
					fields: [
						{
							id: 'objetivo',
							label: 'Objetivo de la clase',
							type: 'short_text',
							description: 'Indique el objetivo principal',
							required: true,
							order: 1,
						},
						{
							id: 'motivacion',
							label: 'Actividad de motivación',
							type: 'long_text',
							description: 'Describa la actividad de inicio',
							required: false,
							order: 2,
						},
					],
				},
			],
		};
	}

	async getActiveTemplate(
		instituteId: number,
		year?: number,
	): Promise<LessonPlanTemplate | null> {
		const where: any = { institute: { id: instituteId }, isActive: true };
		if (year) where.year = year;
		let template = await this.templateRepository.findOne({
			where,
			order: { version: 'DESC', createdAt: 'DESC' },
		});
		if (!template && year) {
			// fallback: any active template for the institute
			template = await this.templateRepository.findOne({
				where: { institute: { id: instituteId }, isActive: true },
				order: { year: 'DESC', version: 'DESC', createdAt: 'DESC' },
			});
		}
		return template || null;
	}

	async getTemplateHistory(instituteId: number): Promise<LessonPlanTemplate[]> {
		return this.templateRepository.find({
			where: { institute: { id: instituteId } },
			order: { version: 'DESC', createdAt: 'DESC' },
		});
	}

	async createOrCloneTemplate(
		dto: CreateLessonPlanTemplateDto,
		instituteId: number,
		userId?: number,
	): Promise<LessonPlanTemplate> {
		const institute = await this.instituteRepository.findOne({
			where: { id: instituteId },
		});
		if (!institute) {
			throw new NotFoundException(`Institute ${instituteId} not found`);
		}

		const year = dto.year || new Date().getFullYear();

		// deactivate previous active if cloning/creating new version
		const previousActive = await this.getActiveTemplate(instituteId, year);

		let schema: any;
		let version: number;

		if (!previousActive) {
			schema = dto.schema || this.defaultSchema();
			version = 1;
		} else {
			version = previousActive.version + 1;
			schema = dto.schema
				? dto.schema
				: JSON.parse(JSON.stringify(previousActive.schema));
			previousActive.isActive = false;
			await this.templateRepository.save(previousActive);
		}

		const createdBy = userId
			? await this.userRepository.findOne({ where: { id: userId } })
			: null;

		const template = this.templateRepository.create({
			title: dto.title || 'Formato General de Planeación',
			version,
			year,
			isActive: true,
			schema,
			institute,
			createdBy,
		});

		return this.templateRepository.save(template);
	}

	async getPlanByLesson(lessonId: number): Promise<any> {
		const plan = await this.planRepository.findOne({
			where: { lesson: { id: lessonId } },
			relations: ['template', 'teacher'],
		});
		if (!plan) return null;
		const schema = plan.schemaSnapshot || plan.template?.schema;
		return {
			id: plan.id,
			lessonId,
			templateId: plan.template?.id,
			version: plan.template?.version,
			data: plan.data,
			schema,
			teacherId: plan.teacher?.id,
			createdAt: plan.createdAt,
			updatedAt: plan.updatedAt,
		};
	}

	async savePlan(
		lessonId: number,
		data: Record<string, any>,
		teacherId?: number,
	): Promise<any> {
		const lesson = await this.lessonRepository.findOne({
			where: { id: lessonId },
			relations: ['institute'],
		});
		if (!lesson) {
			throw new NotFoundException(`Lesson ${lessonId} not found`);
		}

		let plan = await this.planRepository.findOne({
			where: { lesson: { id: lessonId } },
			relations: ['template'],
		});

		if (!plan) {
			const instituteId = lesson.institute?.id;
			const activeTemplate = await this.getActiveTemplate(
				instituteId,
				lesson.year,
			);
			if (!activeTemplate) {
				throw new BadRequestException('No active lesson plan template found');
			}
			const teacher = teacherId
				? await this.userRepository.findOne({ where: { id: teacherId } })
				: null;
			plan = this.planRepository.create({
				lesson,
				template: activeTemplate,
				data,
				schemaSnapshot: activeTemplate.schema,
				teacher,
			});
		} else {
			plan.data = data;
			if (teacherId) {
				const teacher = await this.userRepository.findOne({
					where: { id: teacherId },
				});
				if (teacher) plan.teacher = teacher;
			}
		}

		const saved = await this.planRepository.save(plan);
		return this.getPlanByLesson(lessonId);
	}
}