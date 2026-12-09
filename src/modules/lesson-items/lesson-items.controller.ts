import { Body, Controller, Post } from '@nestjs/common';
import { Auth, User } from 'src/common/decorators';
import { User as UserEntity } from '../users/user.entity';
import { CreateLessonItemDto } from './dto/create-lesson-item.dto';
import { LessonItemsService } from './lesson-items.service';

@Controller('lesson-items')
export class LessonItemsController {
	constructor(private readonly lessonItemsService: LessonItemsService) {}

	@Auth()
	@Post()
	create(
		@Body() createLessonItemDto: CreateLessonItemDto,
		@User() user: UserEntity,
	) {
		return this.lessonItemsService.create(createLessonItemDto, user);
	}
}
