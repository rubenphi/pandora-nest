import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Answer } from './answer.entity';
import { CreateAnswerDto, UpdateAnswerDto, QueryAnswerDto } from './dto';
import { Option } from '../options/option.entity';
import { Question } from '../questions/question.entity';
import { Group } from '../groups/group.entity';
import { Quiz } from '../quizzes/quiz.entity';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { CourseAccessService } from 'src/common/authorization/course-access.service';

@Injectable()
export class AnswersService {
	constructor(
		@InjectRepository(Answer)
		private readonly answerRepository: Repository<Answer>,
		@InjectRepository(Option)
		private readonly optionRepository: Repository<Option>,
		@InjectRepository(Question)
		private readonly questionRepository: Repository<Question>,
		@InjectRepository(Group)
		private readonly groupRepository: Repository<Group>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(Quiz)
		private readonly quizRepository: Repository<Quiz>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		private readonly courseAccessService: CourseAccessService,
	) {}

	private async resolveQuizForAnswer(quizId: number): Promise<Quiz> {
		return this.quizRepository
			.findOneOrFail({
				where: { id: quizId },
				relations: ['institute', 'lesson', 'lesson.course', 'lesson.institute'],
			})
			.catch(() => {
				throw new NotFoundException('Quiz not found');
			});
	}

	private getQuizInstituteId(quiz: Quiz): number | null {
		return quiz.institute?.id ?? quiz.lesson?.institute?.id ?? null;
	}

	private resolveInstituteId(quiz: Quiz, fallback: number): number {
		return this.getQuizInstituteId(quiz) ?? fallback;
	}

	private getQuizCourseId(quiz: Quiz): number | null {
		return quiz.lesson?.course?.id ?? null;
	}

	async getAnswers(queryAnswer: QueryAnswerDto, user: User): Promise<Answer[]> {
		if (queryAnswer) {
			return await this.answerRepository.find({
				where: {
					option: { id: queryAnswer.optionId },
					question: {
						id: queryAnswer.questionId,
						quiz: {
							id: queryAnswer.quizId,
						},
					},
					group: { id: queryAnswer.groupId },
					user: { id: queryAnswer.userId },
					exist: queryAnswer.exist,
					institute: {
						id:
							isGlobalAdmin(user)
								? queryAnswer.instituteId
								: user.institute.id,
					},
				},
				relations: [
					'option',
					'question',
					'question.quiz',
					'group',
					'user',
					'institute',
				],
			});
		} else {
			return await this.answerRepository.find({
				relations: [
					'option',
					'question',
					'question.quiz',
					'group',
					'user',
					'institute',
				],
			});
		}
	}

	async getAnswer(id: number, user: User): Promise<Answer> {
		const answer: Answer = await this.answerRepository
			.findOneOrFail({
				where: { id },
				relations: [
					'option',
					'question',
					'question.quiz',
					'group',
					'user',
					'institute',
				],
			})
			.catch(() => {
				throw new NotFoundException('Answer not found');
			});
		if (!isGlobalAdmin(user) && answer.institute.id !== user.institute.id) {
			throw new ForbiddenException('You are not allowed to see this answer');
		}
		return answer;
	}
	async createAnswer(answerDto: CreateAnswerDto, user: User): Promise<Answer> {
		const quiz: Quiz = await this.resolveQuizForAnswer(answerDto.quizId);

		const quizInstituteId = this.getQuizInstituteId(quiz);
		if (
			quizInstituteId !== null &&
			!isGlobalAdmin(user) &&
			user.institute.id !== quizInstituteId
		) {
			throw new ForbiddenException('You are not allowed to create this answer');
		}

		const question: Question = await this.questionRepository
			.findOneOrFail({
				where: { id: answerDto.questionId },
				relations: ['quiz'],
			})
			.catch(() => {
				throw new NotFoundException('Question not found');
			});

		if (!question.quiz || question.quiz.id !== quiz.id) {
			throw new BadRequestException(
				'La pregunta no pertenece al cuestionario indicado.',
			);
		}

		let existingAnswerWhere: Answer | null = null;

		let group: Group | undefined;
		let userEntity: User | undefined;

		if (quiz.quizType === 'individual') {
			if (!answerDto.userId) {
				throw new BadRequestException(
					'For individual quizzes, userId is required.',
				);
			}
			if (answerDto.groupId) {
				throw new BadRequestException(
					'For individual quizzes, groupId should not be provided.',
				);
			}
			userEntity = await this.userRepository
				.findOneOrFail({
					where: { id: answerDto.userId },
				})
				.catch(() => {
					throw new NotFoundException('User not found');
				});
			existingAnswerWhere = await this.answerRepository.findOne({
				where: {
					question: { id: answerDto.questionId },

					user: { id: answerDto.userId },
					exist: true,
				},
			});
		} else if (quiz.quizType === 'group') {
			if (!answerDto.userId) {
				throw new BadRequestException('For group quizzes, userId is required.');
			}
			if (!answerDto.groupId) {
				throw new BadRequestException(
					'For group quizzes, groupId is required.',
				);
			}
			userEntity = await this.userRepository
				.findOneOrFail({
					where: { id: answerDto.userId },
				})
				.catch(() => {
					throw new NotFoundException('User not found');
				});
			group = await this.groupRepository
				.findOneOrFail({
					where: { id: answerDto.groupId },
				})
				.catch(() => {
					throw new NotFoundException('Group not found');
				});

			existingAnswerWhere = await this.answerRepository.findOne({
				where: {
					question: { id: answerDto.questionId },

					group: { id: answerDto.groupId },

					exist: true,
				},
			});
		} else {
			throw new BadRequestException('Invalid quiz type.');
		}

		await this.courseAccessService.assertAnswerScope({
			actor: user,
			courseId: this.getQuizCourseId(quiz),
			answerUserId: userEntity.id,
			groupId: answerDto.groupId,
		});

		if (existingAnswerWhere) {
			throw new BadRequestException(
				'Esta pregunta ya fue respondida por este grupo o usuario en este quiz',
			);
		}

		const option: Option = await this.optionRepository
			.findOneOrFail({
				where: { id: answerDto.optionId },
				relations: ['question'],
			})
			.catch(() => {
				throw new NotFoundException('Option not found');
			});

		if (!question.available || option.question.id !== question.id) {
			throw new ForbiddenException(
				'Debe esperar que la pregunta esté disponible',
			);
		}

		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id: this.resolveInstituteId(quiz, answerDto.instituteId) },
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});

		const points: number = option.correct ? question.points : 0;
		const answer: Answer = await this.answerRepository.create({
			option,
			question,
			group,
			user: userEntity,
			points,
			quiz,
			institute,
			exist: answerDto.exist,
		});
		return this.answerRepository.save(answer);
	}

	async createBulkAnswers(
		answersDto: CreateAnswerDto[],
		user: User,
	): Promise<Answer[]> {
		const savedAnswers: Answer[] = [];

		for (const answerDto of answersDto) {
			const quiz: Quiz = await this.resolveQuizForAnswer(answerDto.quizId);

			const quizInstituteId = this.getQuizInstituteId(quiz);
			if (
				quizInstituteId !== null &&
				!isGlobalAdmin(user) &&
				user.institute.id !== quizInstituteId
			) {
				throw new ForbiddenException(
					'You are not allowed to create answers for this institute',
				);
			}

			const question: Question = await this.questionRepository
				.findOneOrFail({
					where: { id: answerDto.questionId },
					relations: ['quiz'],
				})
				.catch(() => {
					throw new NotFoundException(
						`Question with ID ${answerDto.questionId} not found`,
					);
				});

			if (!question.quiz || question.quiz.id !== quiz.id) {
				throw new BadRequestException(
					'La pregunta no pertenece al cuestionario indicado.',
				);
			}

			const instituteId = this.resolveInstituteId(quiz, answerDto.instituteId);
			const institute: Institute = await this.instituteRepository
				.findOneOrFail({
					where: { id: instituteId },
				})
				.catch(() => {
					throw new NotFoundException(
						`Institute with ID ${instituteId} not found`,
					);
				});

			let group: Group | undefined;
			let userEntity: User | undefined;
			const existingAnswerWhere: any = {
				question: { id: answerDto.questionId },
				quiz: { id: answerDto.quizId },
				exist: true,
			};

			if (quiz.quizType === 'individual') {
				if (!answerDto.userId) {
					throw new BadRequestException(
						'For individual quizzes, userId is required.',
					);
				}
				if (answerDto.groupId) {
					throw new BadRequestException(
						'For individual quizzes, groupId should not be provided.',
					);
				}
				userEntity = await this.userRepository
					.findOneOrFail({
						where: { id: answerDto.userId },
					})
					.catch(() => {
						throw new NotFoundException(
							`User with ID ${answerDto.userId} not found`,
						);
					});
				existingAnswerWhere.user = { id: answerDto.userId };
			} else if (quiz.quizType === 'group') {
				if (!answerDto.userId) {
					throw new BadRequestException(
						'For group quizzes, userId is required.',
					);
				}
				if (!answerDto.groupId) {
					throw new BadRequestException(
						'For group quizzes, groupId is required.',
					);
				}
				userEntity = await this.userRepository
					.findOneOrFail({
						where: { id: answerDto.userId },
					})
					.catch(() => {
						throw new NotFoundException(
							`User with ID ${answerDto.userId} not found`,
						);
					});
				group = await this.groupRepository
					.findOneOrFail({
						where: { id: answerDto.groupId },
					})
					.catch(() => {
						throw new NotFoundException(
							`Group with ID ${answerDto.groupId} not found`,
						);
					});
				existingAnswerWhere.group = { id: answerDto.groupId };
			} else {
				throw new BadRequestException('Invalid quiz type.');
			}

			await this.courseAccessService.assertAnswerScope({
				actor: user,
				courseId: this.getQuizCourseId(quiz),
				answerUserId: userEntity.id,
				groupId: answerDto.groupId,
			});

			const existingAnswer = await this.answerRepository.findOne({
				where: existingAnswerWhere,
			});

			const option: Option = await this.optionRepository
				.findOneOrFail({
					where: { id: answerDto.optionId },
					relations: ['question'],
				})
				.catch(() => {
					throw new NotFoundException(
						`Option with ID ${answerDto.optionId} not found`,
					);
				});

			if (option.question.id !== question.id) {
				throw new BadRequestException(
					'La opción seleccionada no pertenece a la pregunta indicada.',
				);
			}

			const points: number = option.correct ? question.points : 0;
			let answerToSave: Answer;
			//si la pregunta ya fue respondida se sobreescribe
			if (existingAnswer) {
				answerToSave = await this.answerRepository.preload({
					id: existingAnswer.id,
					option,
					question,
					group,
					user: userEntity,
					points,
					quiz,
					institute,
					exist: answerDto.exist,
				});
			} else {
				answerToSave = this.answerRepository.create({
					option,
					question,
					group,
					user: userEntity,
					points,
					quiz,
					institute,
					exist: answerDto.exist,
				});
			}
			savedAnswers.push(await this.answerRepository.save(answerToSave));
		}

		return savedAnswers;
	}

async updateAnswer(
    id: number,
    answerDto: UpdateAnswerDto,
    user: User,
): Promise<Answer> {
    if (
        !isGlobalAdmin(user) &&
        user.institute.id !== answerDto.instituteId
    ) {
        throw new ForbiddenException('You are not allowed to update this answer');
    }
    
    const quiz: Quiz = await this.quizRepository
        .findOneOrFail({
            where: { id: answerDto.quizId },
        })
        .catch(() => {
            throw new NotFoundException('Quiz not found');
        });

    let group: Group | undefined;
    let userEntity: User | undefined;

    if (quiz.quizType === 'individual') {
        if (!answerDto.userId) {
            throw new BadRequestException(
                'For individual quizzes, userId is required.',
            );
        }
        if (answerDto.groupId) {
            throw new BadRequestException(
                'For individual quizzes, groupId should not be provided.',
            );
        }
        userEntity = await this.userRepository
            .findOneOrFail({
                where: { id: answerDto.userId },
            })
            .catch(() => {
                throw new NotFoundException('User not found');
            });
    } else if (quiz.quizType === 'group') {
        if (!answerDto.userId) {
            throw new BadRequestException('For group quizzes, userId is required.');
        }
        if (!answerDto.groupId) {
            throw new BadRequestException(
                'For group quizzes, groupId is required.',
            );
        }
        userEntity = await this.userRepository
            .findOneOrFail({
                where: { id: answerDto.userId },
            })
            .catch(() => {
                throw new NotFoundException('User not found');
            });
        group = await this.groupRepository
            .findOneOrFail({
                where: { id: answerDto.groupId },
            })
            .catch(() => {
                throw new NotFoundException('Group not found');
            });
    } else {
        throw new BadRequestException('Invalid quiz type.');
    }

    const option: Option = await this.optionRepository
        .findOneOrFail({
            where: { id: answerDto.optionId },
        })
        .catch(() => {
            throw new NotFoundException('Option not found');
        });
    const question: Question = await this.questionRepository
        .findOneOrFail({
            where: { id: answerDto.questionId },
        })
        .catch(() => {
            throw new NotFoundException('Question not found');
        });
    const institute: Institute = await this.instituteRepository
        .findOneOrFail({
            where: { id: answerDto.instituteId },
        })
        .catch(() => {
            throw new NotFoundException('Institute not found');
        });

    const answer: Answer = await this.answerRepository.preload({
        id: id,
        option,
        question,
        group,
        user: userEntity,
        institute,
        exist: answerDto.exist,
    });
    
    if (!answer) {
        throw new NotFoundException(
            'The answer you want to update does not exist',
        );
    }
    
    answer.points = option.correct ? question.points : 0;
    return this.answerRepository.save(answer);
}

	async deleteAnswer(id: number, user: User): Promise<void> {
		const answer: Answer = await this.answerRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException(
					'The answer you want to delete does not exist',
				);
			});

		if (!isGlobalAdmin(user) && user.institute.id !== answer.institute.id) {
			throw new ForbiddenException('You are not allowed to delete this answer');
		}

		await this.answerRepository.remove(answer);
	}

	async deleteAnswersByQuestion(questionId: number, user: User): Promise<void> {
		const question = await this.questionRepository
			.findOneOrFail({
				where: { id: questionId },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Question not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== question.institute.id) {
			throw new ForbiddenException(
				'You are not allowed to delete answers for this question',
			);
		}

		const answers: Answer[] = await this.answerRepository.find({
			where: { question: { id: questionId } },
		});

		if (answers.length > 0) {
			await this.answerRepository.remove(answers);
		}
	}

	async bonusToAnswer(id: number, user: User): Promise<void> {
		const option: Option = await this.optionRepository
			.findOneOrFail({
				where: { question: { id: id }, correct: true },
			})
			.catch(() => {
				throw new NotFoundException('Option not found');
			});

		const answer: Answer = await this.answerRepository
			.findOneOrFail({
				where: { question: { id: id }, option: { id: option.id } },
				order: { id: 'ASC' },
				relations: ['institute', 'question'],
			})
			.catch(() => {
				throw new NotFoundException('Answer not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== answer.institute.id) {
			throw new ForbiddenException('You are not allowed to update this answer');
		}

		const answerUpdated: Answer = await this.answerRepository.preload({
			id: answer.id,
			points: answer.question.points,
		});
		await this.answerRepository.save(answerUpdated);

		const questionUpdated: Question = await this.questionRepository.preload({
			id: id,
			available: false,
		});
		this.questionRepository.save(questionUpdated);

		if (!answer) {
			throw new NotFoundException(
				'The answer you want to update does not exist',
			);
		}
	}
}
