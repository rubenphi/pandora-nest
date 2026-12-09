import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LessonItem } from './lesson-item.entity';

import { CreateLessonItemDto } from './dto/create-lesson-item.dto';
import { Lesson } from '../lessons/lesson.entity';
import { User } from '../users/user.entity';

@Injectable()
export class LessonItemsService {
	constructor(
		@InjectRepository(LessonItem)
		private readonly lessonItemRepository: Repository<LessonItem>,
		@InjectRepository(Lesson)
		private readonly lessonRepository: Repository<Lesson>,
	) {}

	async create(
		createLessonItemDto: CreateLessonItemDto,
		user?: User,
	): Promise<LessonItem> {
		const { lessonId, contentType, contentId } = createLessonItemDto;

		const lesson = await this.lessonRepository.findOne({
			where: { id: lessonId },
			relations: ['institute'],
		});

		if (!lesson) {
			throw new NotFoundException('Lesson not found');
		}
		if (
			user?.institute?.id &&
			lesson.institute?.id &&
			Number(lesson.institute.id) !== Number(user.institute.id)
		) {
			throw new ForbiddenException('No tienes permiso en esta institución');
		}

		const order =
			(await this.lessonItemRepository.count({ where: { lesson } })) + 1;

		const newLessonItem = this.lessonItemRepository.create({
			lesson,
			contentType,
			contentId,
			order,
		});

		return this.lessonItemRepository.save(newLessonItem);
	}
}
