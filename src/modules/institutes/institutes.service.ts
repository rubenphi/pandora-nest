import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Not, Repository } from 'typeorm';

import { Institute } from './institute.entity';
import { Lesson } from '../lessons/lesson.entity';
import {
	CreateInstituteDto,
	UpdateInstituteDto,
	QueryInstituteDto,
} from './dto';
import { Course } from '../courses/course.entity';
import { Group } from '../groups/group.entity';
import { User } from '../users/user.entity';
import { Role } from '../auth/roles.decorator';
import { Invitation } from '../invitations/invitation.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { QueryUsersOfCourseDto } from '../courses/dto/query-user.dto';

@Injectable()
export class InstitutesService {
	constructor(
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepository: Repository<UserToCourse>,
	) {}

	async getInstitutes(queryInstitute: QueryInstituteDto): Promise<Institute[]> {
		if (queryInstitute) {
			return await this.instituteRepository.find({
				where: {
					name: queryInstitute.name ? ILike(`%${queryInstitute.name}%`) : null,
					exist: queryInstitute.exist,
				},
				relations: ['owner'],
			});
		} else {
			return await this.instituteRepository.find();
		}
	}
	async getInstitute(id: number): Promise<Institute> {
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
				relations: ['owner'],
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		return institute;
	}

	async createInstitute(
		instituteDto: CreateInstituteDto,
		user: User,
	): Promise<Institute> {
		const { institute, ...userWithoutInstitute } = user;

		const instituteToSave: Institute = await this.instituteRepository.create({
			name: instituteDto.name,
			exist: instituteDto.exist,
			owner: userWithoutInstitute,
		});
		const respuesta = await this.instituteRepository.save(instituteToSave);
		await this.userRepository.update(user.id, {
			rol: Role.Director,
			institute: instituteToSave,
		});
		return respuesta;
	}
	async updateInstitute(
		id: number,
		instituteDto: UpdateInstituteDto,
		user: User,
	): Promise<Institute> {
		if (
			user.rol !== Role.Admin &&
			(user.rol !== Role.Director || user.institute?.id !== id)
		) {
			throw new ForbiddenException(
				'Only an administrator or the institute rector can update this institute',
			);
		}

		const updateData: any = { id };
		if (instituteDto.name !== undefined) updateData.name = instituteDto.name;
		if (instituteDto.exist !== undefined) updateData.exist = instituteDto.exist;
		if (instituteDto.academicConfig !== undefined) updateData.academicConfig = instituteDto.academicConfig;
		if (instituteDto.nameOrder !== undefined) updateData.nameOrder = instituteDto.nameOrder;

		const institute: Institute = await this.instituteRepository.preload(updateData);
		if (!institute) {
			throw new NotFoundException(
				'The institute you want to update does not exist',
			);
		}
		if (instituteDto.ownerId) {
			const owner: User = await this.userRepository
				.findOne({
					where: { id: instituteDto.ownerId },
					relations: ['institute'],
				})
				.catch(() => {
					throw new NotFoundException('User not found');
				});
			if (owner.institute.id !== id)
				throw new BadRequestException(
					'The new owner must belong to the institute.',
				);
			institute.owner = owner;
			await this.userRepository.update(instituteDto.ownerId, {
				rol: Role.Director,
			});
		}

		return this.instituteRepository.save(institute);
	}

	async deleteInstitute(id: number): Promise<void> {
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
			})
			.catch(() => {
				throw new NotFoundException(
					'The institute you want to delete does not exist',
				);
			});

		this.instituteRepository.remove(institute);
	}

	async getLessonsByInstitute(id: number, user: User): Promise<Lesson[]> {
		if (user.rol !== Role.Admin && user.institute.id !== id)
			throw new ForbiddenException(
				'You are not allowed to see lessons of this institute',
			);
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
				relations: ['lessons'],
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		return institute.lessons;
	}

	async getCoursesByInstitute(id: number, user: User): Promise<Course[]> {
		if (user.rol !== Role.Admin && user.institute.id !== id)
			throw new ForbiddenException(
				'You are not allowed to see courses of this institute',
			);
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
				relations: ['courses'],
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		return institute.courses;
	}

	async getInvitationsByInstitute(
		id: number,
		user: User,
	): Promise<Invitation[]> {
		if (user.rol !== Role.Admin && user.institute.id !== id)
			throw new ForbiddenException(
				'You are not allowed to see courses of this institute',
			);
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
				relations: ['invitations'],
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		return institute.invitations;
	}

	async getUsersWhithoutCourse(
		id: number,
		user: User,
		queryUser: QueryUsersOfCourseDto,
	): Promise<User[]> {
		if (user.rol !== Role.Admin && user.institute.id !== id) {
			throw new ForbiddenException('You are not allowed to see this course');
		}
		if (user.rol === Role.Student) {
			const isStudentEnrolled = await this.userToCourseRepository.count({
				where: {
					user: { id: user.id },
					course: { id },
					active: true,
				},
			});
			if (isStudentEnrolled === 0) {
				throw new ForbiddenException('You are not allowed to see this course');
			}
		}
		let institute: Institute;
		let usersWithoutCourses: User[];
		if (queryUser.year !== 0) {
			institute = await this.instituteRepository.findOneOrFail({
				where: { id, users: { courses: { year: Not(queryUser.year) } } },
				relations: ['users', 'users.courses', 'users.courses.course'],
			});

			usersWithoutCourses = institute.users;
		} else {
			institute = await this.instituteRepository.findOneOrFail({
				where: { id },
				relations: ['users'],
			});

			usersWithoutCourses = await this.userRepository
				.createQueryBuilder('user')
				.leftJoin('user.courses', 'course', 'course.active = :active', {
					active: true,
				})
				.where('user.instituteId = :instituteId', { instituteId: id })
				.andWhere('course.id IS NULL')
				.getMany();

				
				
		}

		return usersWithoutCourses;
	}

	async getGroupsByInstitute(id: number, user: User): Promise<Group[]> {
		if (user.rol !== Role.Admin && user.institute.id !== id)
			throw new ForbiddenException(
				'You are not allowed to see groups of this institute',
			);
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id },
				relations: ['groups'],
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
		return institute.groups;
	}
}
