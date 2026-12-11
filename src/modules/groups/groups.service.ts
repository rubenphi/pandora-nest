import {
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { Group } from './group.entity';
import { CreateGroupDto, QueryGroupDto, UpdateGroupDto } from './dto';
import { Course } from '../courses/course.entity';
import { Answer } from '../answers/answer.entity';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { UserToGroup } from '../users/userToGroup.entity';
import { AddUserToGroupDto } from './dto/add-user.dto';
import { RemoveUserFromGroupDto } from './dto/remove-users.dto';
import { UpdateUserFromGroupDto } from './dto/update-users.dto';
import { UserToCourse } from '../users/userToCourse.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { IsNull } from 'typeorm';

@Injectable()
export class GroupsService {
	constructor(
		@InjectRepository(Group)
		private readonly groupRepository: Repository<Group>,
		@InjectRepository(Course)
		private readonly courseRepository: Repository<Course>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(UserToGroup)
		private readonly userToGroupRepository: Repository<UserToGroup>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepository: Repository<UserToCourse>,
		@InjectRepository(CourseAreaTeacher)
		private readonly courseAreaTeacherRepository: Repository<CourseAreaTeacher>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
	) {}

	private async hasTeacherCourseAccess(userId: number, courseId: number) {
		const count = await this.courseAreaTeacherRepository.count({
			where: [
				{ teacher: { id: userId }, course: { id: courseId }, active: true },
				{
					teacher: { id: userId },
					course: { id: courseId },
					active: true,
					year: IsNull(),
				},
			],
		});
		return count > 0;
	}

	async getGroups(queryGroup: QueryGroupDto, user: User): Promise<Group[]> {
		if (queryGroup) {
			return await this.groupRepository.find({
				where: {
					name: queryGroup.name,
					course: { id: queryGroup.courseId },
					year: queryGroup.year,
					active: queryGroup.active,
					exist: queryGroup.exist,
					institute: {
						id:
							isGlobalAdmin(user)
								? queryGroup.instituteId
								: user.institute.id,
					},
				},
				relations: ['course', 'institute', 'usersToGroup'],
			});
		} else {
			return await this.groupRepository.find({
				relations: ['course', 'institute'],
			});
		}
	}

	async getGroup(id: number, user: User): Promise<Group> {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['course', 'institute', 'usersToGroup'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}
				if (user.rol === Role.Student) {
			const isStudentEnrolled = await this.userToCourseRepository.count({
				where: {
					user: { id: user.id },
					course: { id: group.course.id },
					active: true,
				},
			});
			if (isStudentEnrolled === 0) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		} else if (user.rol === Role.Teacher) {
			const allowed = await this.hasTeacherCourseAccess(user.id, group.course.id);
			if (!allowed) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		}
		return group;
	}
	async createGroup(groupDto: CreateGroupDto, user: User): Promise<Group> {
		if (!isGlobalAdmin(user) && user.institute.id !== groupDto.instituteId) {
			throw new ForbiddenException('You are not allowed to create this group');
		}
		const course: Course = await this.courseRepository
			.findOneOrFail({
				where: { id: groupDto.courseId },
			})
			.catch(() => {
				throw new NotFoundException('Course not found');
			});
		const institute: Institute = await this.instituteRepository
			.findOneOrFail({
				where: { id: groupDto.instituteId },
			})
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});

		const group: Group = await this.groupRepository.create({
			name: groupDto.name,
			institute,
			course,
			year: groupDto.year,
			exist: groupDto.exist,
			active: groupDto.active,
		});
		return this.groupRepository.save(group);
	}
	async updateGroup(
		id: number,
		groupDto: UpdateGroupDto,
		user: User,
	): Promise<Group> {
		const existingGroup: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['course', 'institute'],
			})
			.catch(() => {
				throw new NotFoundException(
					'The group you want to update does not exist',
				);
			});

		const instituteId = groupDto.instituteId ?? existingGroup.institute?.id;
		if (!isGlobalAdmin(user) && user.institute.id !== instituteId) {
			throw new ForbiddenException('You are not allowed to update this group');
		}

		let course = existingGroup.course;
		if (groupDto.courseId && groupDto.courseId !== existingGroup.course?.id) {
			course = await this.courseRepository
				.findOneOrFail({
					where: { id: groupDto.courseId },
				})
				.catch(() => {
					throw new NotFoundException('Course not found');
				});
		}

		let institute = existingGroup.institute;
		if (groupDto.instituteId && groupDto.instituteId !== existingGroup.institute?.id) {
			institute = await this.instituteRepository
				.findOneOrFail({
					where: { id: groupDto.instituteId },
				})
				.catch(() => {
					throw new NotFoundException('Institute not found');
				});
		}

		const group: Group = await this.groupRepository.preload({
			id: id,
			name: groupDto.name ?? existingGroup.name,
			institute,
			course,
			year: groupDto.year ?? existingGroup.year,
			exist: groupDto.exist !== undefined ? groupDto.exist : existingGroup.exist,
			active: groupDto.active !== undefined ? groupDto.active : existingGroup.active,
		});
		if (!group) {
			throw new NotFoundException(
				'The group you want to update does not exist',
			);
		}

		// Si el grupo se estÃ¡ desactivando o marcando como inexistente, desactivar membresÃ­as
		if (group.active === false || group.exist === false) {
			await this.userToGroupRepository.update(
				{ group: { id: group.id } },
				{ active: false },
			);
		}

		return this.groupRepository.save(group);
	}

	async deleteGroup(id: number): Promise<void> {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['answers', 'usersToGroup'],
			})
			.catch(() => {
				throw new NotFoundException(
					'The group you want to delete does not exist',
				);
			});

		// Desactivar todas las membresÃ­as activas de este grupo
		await this.userToGroupRepository.update(
			{ group: { id: group.id } },
			{ active: false },
		);

		// Si tiene respuestas o usuarios vinculados histÃ³ricamente, hacer soft-delete
		if (
			(group.answers && group.answers.length > 0) ||
			(group.usersToGroup && group.usersToGroup.length > 0)
		) {
			group.active = false;
			group.exist = false;
			await this.groupRepository.save(group);
		} else {
			await this.groupRepository.remove(group);
		}
	}
	async getAnswersByGroup(id: number, user: User): Promise<Answer[]> {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['answers', 'course', 'institute'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}
				if (user.rol === Role.Student) {
			const isStudentEnrolled = await this.userToCourseRepository.count({
				where: {
					user: { id: user.id },
					course: { id: group.course.id },
					active: true,
				},
			});
			if (isStudentEnrolled === 0) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		} else if (user.rol === Role.Teacher) {
			const allowed = await this.hasTeacherCourseAccess(user.id, group.course.id);
			if (!allowed) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		}
		return group.answers;
	}

	async getUsersByGroup(
		id: number,
		year: number,
		user: User,
	): Promise<UserToGroup[]> {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['usersToGroup', 'usersToGroup.user', 'institute', 'course'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});
		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}
				if (user.rol === Role.Student) {
			const isStudentEnrolled = await this.userToCourseRepository.count({
				where: {
					user: { id: user.id },
					course: { id: group.course.id },
					active: true,
				},
			});
			if (isStudentEnrolled === 0) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		} else if (user.rol === Role.Teacher) {
			const allowed = await this.hasTeacherCourseAccess(user.id, group.course.id);
			if (!allowed) {
				throw new ForbiddenException('You are not allowed to see this group');
			}
		}
		return group.usersToGroup.filter(
			(userToGroup) => userToGroup.active && userToGroup.year == year,
		);
	}

	async addUserToGroup(
		id: number,
		usersToAdd: AddUserToGroupDto[],
		user: User,
	) {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}

		const usersToAddInGroup: User[] = await this.userRepository.find({
			where: { id: In(usersToAdd.map((userToAdd) => userToAdd.userId)) },
		});

		const usersToGroup: UserToGroup[] = await Promise.all(
			usersToAdd.map(async (userToAdd) => {
				// Deactivate all other active groups for this user in the same year
				await this.userToGroupRepository.update(
					{ user: { id: userToAdd.userId }, year: userToAdd.year },
					{ active: false },
				);

				const userToGroup: UserToGroup = this.userToGroupRepository.create({
					user: usersToAddInGroup.find((user) => user.id === userToAdd.userId),
					group,
					year: userToAdd.year,
					active: true, // Explicitly set to true
				});
				return userToGroup;
			}),
		);
		return this.userToGroupRepository.save(usersToGroup);
	}

	async updateUserFromGroup(
		id: number,
		usersToUpdate: UpdateUserFromGroupDto,
		user: User,
	) {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}

		const userToUpdate: User = await this.userRepository
			.findOneOrFail({
				where: { id: usersToUpdate.userIdToUpdate },
			})
			.catch(() => {
				throw new NotFoundException('User not found');
			});

		// If the user is being activated in this group, deactivate them from all others first.
		if (usersToUpdate.active) {
			await this.userToGroupRepository.update(
				{ user: { id: userToUpdate.id } },
				{ active: false },
			);
		}

		const userToUpdateFromGroup: UserToGroup =
			await this.userToGroupRepository.findOneOrFail({
				where: {
					user: { id: userToUpdate.id },
					group: { id: group.id },
				},
				order: { createdAt: 'DESC' },
			});

		userToUpdateFromGroup.active = usersToUpdate.active;

		await this.userToGroupRepository.save(userToUpdateFromGroup);

		return userToUpdateFromGroup;
	}

	async removeUserFromGroup(
		id: number,
		usersToRemove: RemoveUserFromGroupDto,
		user: User,
	) {
		const group: Group = await this.groupRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});

		if (!isGlobalAdmin(user) && user.institute.id !== group.institute.id) {
			throw new ForbiddenException('You are not allowed to see this group');
		}

		const userToRemove: User = await this.userRepository
			.findOneOrFail({
				where: { id: usersToRemove.userIdToRemove },
			})
			.catch(() => {
				throw new NotFoundException('User not found');
			});

		const userToRemoveFromGroup: UserToGroup =
			await this.userToGroupRepository.findOneOrFail({
				where: {
					user: { id: userToRemove.id },
					group: { id: group.id },
				},
			});

		await this.userToGroupRepository.remove(userToRemoveFromGroup);

		return userToRemoveFromGroup;
	}
}

