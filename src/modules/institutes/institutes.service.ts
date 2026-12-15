import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, In, Not, Repository } from 'typeorm';
import { existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { getInstituteUploadsDir } from '../../common/utils/paths.util';
import {
	canManageInstitute,
	isGlobalAdmin,
	resolveUserInstituteId,
} from '../../common/utils/tenant.util';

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

	private getFolderBytes(dir: string): number {
		if (!existsSync(dir)) return 0;
		let total = 0;
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				total += this.getFolderBytes(full);
			} else if (entry.isFile()) {
				total += statSync(full).size;
			}
		}
		return total;
	}

	async getPlatformOverview() {
		const institutes = await this.instituteRepository.find({
			relations: ['owner'],
			order: { id: 'ASC' },
		});
		const courseRepo = this.instituteRepository.manager.getRepository(Course);
		const results = [];
		for (const inst of institutes) {
			const usersCount = await this.userRepository.count({
				where: { institute: { id: inst.id } },
			});
			const coursesCount = await courseRepo.count({
				where: { institute: { id: inst.id } },
			});
			const instDir = getInstituteUploadsDir(inst.id);
			const storageBytes = this.getFolderBytes(instDir);
			results.push({
				id: inst.id,
				name: inst.name,
				exist: inst.exist,
				nameOrder: inst.nameOrder || 'lastName-first',
				owner: inst.owner
					? {
							id: inst.owner.id,
							name: inst.owner.name,
							lastName: inst.owner.lastName,
							code: inst.owner.code,
						}
					: null,
				usersCount,
				coursesCount,
				storageBytes,
				storageMB: Math.round((storageBytes / (1024 * 1024)) * 100) / 100,
			});
		}
		return results;
	}

	async getPlatformInstituteAdmins(instituteId: number) {
		await this.getInstitute(instituteId);
		const admins = await this.userRepository.find({
			where: {
				institute: { id: instituteId },
				rol: In([Role.SuperAdmin, Role.Admin, Role.Director]),
			},
			order: { id: 'ASC' },
		});
		return admins.map((u) => ({
			id: u.id,
			name: u.name,
			lastName: u.lastName,
			email: u.email,
			code: u.code,
			document: u.document,
			rol: u.rol,
			exist: u.exist,
		}));
	}

	async createPlatformInstituteAdmin(
		instituteId: number,
		body: {
			name?: string;
			lastName?: string;
			email?: string;
			code?: string;
			password?: string;
			rol?: string;
		},
	) {
		const inst = await this.getInstitute(instituteId);
		const code = body?.code ? String(body.code).trim() : '';
		const password = body?.password ? String(body.password) : '';
		if (!code || !password || password.length < 6) {
			throw new BadRequestException(
				'Código y contraseña (mínimo 6 caracteres) son requeridos',
			);
		}
		const numericCode = Number(String(code).replace(/\D+/g, '')) || 0;
		const existsCode = await this.userRepository.findOne({ where: { code: numericCode } });
		if (existsCode) {
			throw new BadRequestException('Ya existe un usuario con ese código');
		}
		const email = body?.email ? String(body.email).trim() : null;
		if (email) {
			const existsEmail = await this.userRepository.findOne({ where: { email } });
			if (existsEmail) {
				throw new BadRequestException('Ya existe un usuario con ese correo');
			}
		}
		const targetRole =
			body?.rol === Role.Director ? Role.Director : Role.Admin;
		const newAdmin = this.userRepository.create({
			name: body?.name?.trim() || 'Admin',
			lastName: body?.lastName?.trim() || inst.name,
			email,
			code: numericCode,
			document: code,
			password,
			rol: targetRole,
			exist: true,
			institute: inst,
		});
		const saved = await this.userRepository.save(newAdmin);
		return {
			id: saved.id,
			name: saved.name,
			lastName: saved.lastName,
			email: saved.email,
			code: saved.code,
			rol: saved.rol,
			exist: saved.exist,
		};
	}

	async createInstituteWithAdmin(
		body: {
			name: string;
			adminName?: string;
			adminLastName?: string;
			adminEmail?: string;
			adminCode?: string;
			adminPassword?: string;
		},
		creator: User,
	) {
		if (!body?.name || !String(body.name).trim()) {
			throw new BadRequestException('El nombre de la institución es requerido');
		}
		const { institute: _ignored, ...creatorClean } = creator as any;
		const inst = this.instituteRepository.create({
			name: String(body.name).trim(),
			exist: true,
			owner: creatorClean,
		});
		const savedInst = await this.instituteRepository.save(inst);
		getInstituteUploadsDir(savedInst.id);

		let adminUser: User | null = null;
		if (body.adminCode && body.adminPassword) {
			const adminNumericCode = Number(String(body.adminCode).replace(/\D+/g, '')) || 0;
			const existsCode = await this.userRepository.findOne({
				where: { code: adminNumericCode },
			});
			if (existsCode) {
				throw new BadRequestException('Ya existe un usuario con ese código');
			}
			const newAdmin = this.userRepository.create({
				name: body.adminName || 'Admin',
				lastName: body.adminLastName || savedInst.name,
				email: body.adminEmail || null,
				code: adminNumericCode,
				document: String(body.adminCode).trim(),
				password: String(body.adminPassword),
				rol: Role.Admin,
				exist: true,
				institute: savedInst,
			});
			adminUser = await this.userRepository.save(newAdmin);
			delete (adminUser as any).password;
		}

		return {
			institute: savedInst,
			admin: adminUser,
		};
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
		if (!canManageInstitute(user, id, true)) {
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
		const effectiveInstId = resolveUserInstituteId(user, id);
		if (!isGlobalAdmin(user) && effectiveInstId !== Number(id))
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
		const effectiveInstId = resolveUserInstituteId(user, id);
		if (!isGlobalAdmin(user) && effectiveInstId !== Number(id))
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
		const effectiveInstId = resolveUserInstituteId(user, id);
		if (!isGlobalAdmin(user) && effectiveInstId !== Number(id))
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
		const effectiveInstId = resolveUserInstituteId(user, id);
		if (!isGlobalAdmin(user) && effectiveInstId !== Number(id)) {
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
		const effectiveInstId = resolveUserInstituteId(user, id);
		if (!isGlobalAdmin(user) && effectiveInstId !== Number(id))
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
