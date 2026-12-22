import {
	Injectable,
	NotFoundException,
	BadRequestException,
	ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, Not, ILike, In } from 'typeorm';

import { User } from './user.entity';
import { UserGuardian } from './user-guardian.entity';
import { compare } from 'bcryptjs';
import {
	CreateUserDto,
	UpdateUserDto,
	UpdateProfileDto,
	ChangePasswordDto,
	QueryUserDto,
	CreateBulkUserDto,
} from './dto';
import { Institute } from '../institutes/institute.entity';
import { Invitation } from '../invitations/invitation.entity';
import { InvitationsService } from '../invitations/invitations.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { TEACHER_ROLES } from '../subscriptions/plan-catalog';
import { InvitationScope } from '../invitations/invitation-scopes';
import { Course } from '../courses/course.entity'; // Already imported
import { EnrollmentStatus, UserToCourse } from './userToCourse.entity';
import {
	invalidateUserCache,
	invalidateAllowedCoursesCache,
} from 'src/common/cache/request-cache.util';
import { QueryUserCoursesDto } from './dto/query-users-courses.dto';
import { QueryUserGroupsDto } from './dto/query-users-group.dto';
import { UserToGroup } from './userToGroup.entity';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import {
	Role,
	getRoleLevel,
	isSchoolAdmin,
} from '../auth/roles.decorator';
import { UserToGroupDto } from './dto/user-to-group.dto';
import { AssignmentType } from './dto/deactivate-user-assignments.dto';
import { Group } from '../groups/group.entity';
import {
	DEFAULT_DOCUMENT_TYPE,
	normalizeDocumentType,
} from '../../common/vars/document-types';
import {
	allocateNextMarkerCode,
	isStudentRole,
} from './marker-code.util';

@Injectable()
export class UsersService {
	constructor(
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(Invitation)
		private readonly invitationRepository: Repository<Invitation>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepository: Repository<UserToCourse>,
		@InjectRepository(UserToGroup)
		private readonly userToGroupsRepository: Repository<UserToGroup>,
		@InjectRepository(Course) // Inject CourseRepository
		private readonly courseRepository: Repository<Course>,
		@InjectRepository(UserGuardian)
		private readonly userGuardianRepository: Repository<UserGuardian>,
		private readonly invitationsService: InvitationsService,
		private readonly subscriptionsService: SubscriptionsService,
	) {}

	async getUsers(queryUser: QueryUserDto): Promise<User[]> {
		if (Object.entries(queryUser).length != 0) {
			const {
				rol,
				instituteId,
				name,
				lastName,
				code,
				document,
				documentType,
				...rest
			} = queryUser;
			return await this.userRepository.find({
				where: {
					...rest,
					name: name ? ILike(`%${name}%`) : undefined,
					lastName: lastName ? ILike(`%${lastName}%`) : undefined,
					rol: rol ? In(rol) : undefined,
					code: code ? In(code) : undefined,
					document: document ? ILike(`%${document}%`) : undefined,
					documentType: documentType ? In(documentType) : undefined,
					institute: instituteId ? { id: instituteId } : undefined,
				},
				relations: ['institute'],
			});
		} else {
			return await this.userRepository.find();
		}
	}

	private buildLoginIdentifierQuery(cleanCode: string) {
		const isNumeric = /^\d+$/.test(cleanCode);
		const numericCode = isNumeric ? Number(cleanCode) : NaN;
		const isPgInt32 =
			isNumeric && Number.isSafeInteger(numericCode) && numericCode <= 2147483647;

		const qb = this.userRepository
			.createQueryBuilder('user')
			.leftJoinAndSelect('user.institute', 'institute')
			.addSelect('user.password');

		if (isPgInt32) {
			qb.where(
				'(user.code = :numericCode OR LOWER(user.email) = LOWER(:identifier) OR LOWER(user.document) = LOWER(:identifier))',
				{
					numericCode,
					identifier: cleanCode,
				},
			);
		} else {
			qb.where(
				'(LOWER(user.email) = LOWER(:identifier) OR LOWER(user.document) = LOWER(:identifier))',
				{
					identifier: cleanCode,
				},
			);
		}

		return qb.orderBy('user.exist', 'DESC').addOrderBy('user.id', 'ASC');
	}

	async getUsersByLoginIdentifier(code: string): Promise<User[]> {
		const cleanCode = String(code ?? '').trim();
		if (!cleanCode) {
			return [];
		}
		return this.buildLoginIdentifierQuery(cleanCode).getMany();
	}

	async getUserByCode(code: string, user?: User) {
		const cleanCode = String(code ?? '').trim();
		if (!cleanCode) {
			return null;
		}

		const userToReturn = await this.buildLoginIdentifierQuery(cleanCode).getOne();

		if (
			user &&
			userToReturn &&
			user.institute &&
			userToReturn.institute &&
			user.institute.id !== userToReturn.institute.id
		) {
			throw new ForbiddenException('You are not allowed to see this user');
		}

		return userToReturn;
	}
	async getUser(id: number, user?: User): Promise<User> {
		const userToReturn: User = await this.userRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('User not found');
			});
		if (user && user.institute.id !== userToReturn.institute.id) {
			throw new ForbiddenException('You are not allowed to see this user');
		}
		return userToReturn;
	}

	/** Todo usuario tiene documento; si no viene en el payload se usa su código. */
	private toNumericCode(code: string | number | undefined | null): number {
		return Number(String(code ?? '').replace(/\D+/g, '')) || 0;
	}

	private resolveDocument(document: string | undefined | null, code: string): string {
		const value = (document || '').trim();
		return value || (code || '').trim();
	}

	async createUser(userDto: CreateUserDto, userLoged: User): Promise<User> {
		const countUsers = await this.userRepository.count();

		const sameEmail = await this.userRepository.findOne({
			where: { email: userDto.email },
		});
		const numericCode = this.toNumericCode(userDto.code);
		const sameCode = await this.userRepository.findOne({
			where: { code: numericCode },
		});

		if (sameEmail && userDto.email) {
			throw new BadRequestException(
				'You cannot create two users with the same email',
			);
		} else if (sameCode) {
			throw new BadRequestException(
				'You cannot create two users with the same code',
			);
		}

		if (
			userDto.rol === Role.SuperAdmin &&
			userLoged?.rol !== Role.SuperAdmin
		) {
			throw new ForbiddenException(
				'Solo un SuperAdmin puede crear usuarios con rol superadmin',
			);
		}

		const targetInstituteId = Number((userDto as any).instituteId || (userDto as any).institute?.id || userLoged?.institute?.id || 0);
		if (targetInstituteId > 0 && TEACHER_ROLES.includes(String(userDto.rol || '').toLowerCase())) {
			await this.subscriptionsService.assertCanAddTeacher(targetInstituteId, 1);
		}

		const isPrivileged =
			userLoged?.rol === Role.SuperAdmin ||
			userLoged?.rol === Role.Admin ||
			userLoged?.rol === Role.Director ||
			userLoged?.rol === Role.Coordinator;
		const codigoRegistro = userDto.instituteInvitation
			? String(userDto.instituteInvitation).trim()
			: '';
		const dtoInvitacion = codigoRegistro
			? {
					code: codigoRegistro,
					scope: InvitationScope.StudentRegistration,
					instituteId: isPrivileged ? userLoged?.institute?.id : undefined,
				}
			: null;

		let institute: Institute | null = null;
		if (dtoInvitacion) {
			const comprobado = await this.invitationsService.checkCode(
				dtoInvitacion,
				userLoged,
			);
			if (!comprobado.valid || !comprobado.instituteId) {
				throw new BadRequestException('Invalid invitation');
			}
			institute = await this.instituteRepository.findOne({
				where: { id: comprobado.instituteId },
			});
		}

		if (isPrivileged) {
			institute = userLoged?.institute || institute;
		} else if (!institute) {
			throw new BadRequestException(
				'Debes ingresar un código de invitación válido o registrar una institución.',
			);
		}

		const userRole = isPrivileged && userDto.rol ? userDto.rol : 'user';

		const user: User = await this.userRepository.create({
			name: userDto.name,
			lastName: userDto.lastName,
			email: userDto.email,
			code: numericCode,
			document: this.resolveDocument(userDto.document, userDto.code),
			documentType: normalizeDocumentType(userDto.documentType),
			telephone: userDto.telephone,
			institute,
			password: userDto.password,
			rol: userRole,
			exist: userDto.exist !== undefined ? userDto.exist : true,
		});

		// Alta y consumo en la misma transacción: si falla el guardado, el código
		// no queda quemado.
		const returnUser = await this.userRepository.manager.transaction(
			async (manager: EntityManager) => {
				if (isStudentRole(userRole) && institute?.id && !user.markerCode) {
					user.markerCode = await allocateNextMarkerCode(
						manager,
						institute.id,
					);
				}
				const saved = await manager.getRepository(User).save(user);
				if (dtoInvitacion) {
					await this.invitationsService.consumeOrFail(
						dtoInvitacion,
						userLoged,
						manager,
					);
				}
				return saved;
			},
		);
		delete returnUser.password;
		return returnUser;
	}

	async createBulkUsers(
		createBulkUserDto: CreateBulkUserDto,
		userLoged: User,
	): Promise<User[]> {
		const createdUsers: User[] = [];
		for (const userItemDto of createBulkUserDto.users) {
			const numericItemCode = this.toNumericCode(userItemDto.code);
			let targetUser = await this.userRepository.findOne({
				where: { code: numericItemCode },
				relations: ['institute'],
			});

			if (targetUser) {
				// Update existing user
				targetUser.name = userItemDto.name;
				targetUser.lastName = userItemDto.lastName;
				if (userItemDto.email) {
					const existingEmailUser = await this.userRepository.findOne({
						where: { email: userItemDto.email },
					});
					if (!existingEmailUser || existingEmailUser.id === targetUser.id) {
						targetUser.email = userItemDto.email;
					}
				}
				if (userItemDto.password) targetUser.password = userItemDto.password;
				targetUser.exist = userItemDto.exist;
				targetUser.rol = userItemDto.systemRol;

				// La importación no debe sobrescribir documentos ya corregidos
				// manualmente cuando la columna del archivo viene vacía.
				const importedDocument = (userItemDto.document || '').trim();
				if (importedDocument) {
					targetUser.document = importedDocument;
				} else if (!targetUser.document) {
					targetUser.document = userItemDto.code;
				}
				if (
					userItemDto.documentType !== undefined &&
					String(userItemDto.documentType).trim() !== ''
				) {
					targetUser.documentType = normalizeDocumentType(userItemDto.documentType);
				} else if (!targetUser.documentType) {
					targetUser.documentType = DEFAULT_DOCUMENT_TYPE;
				}

				if (
					isStudentRole(targetUser.rol) &&
					!targetUser.markerCode &&
					(targetUser.institute?.id || userLoged?.institute?.id)
				) {
					const instId =
						targetUser.institute?.id || userLoged?.institute?.id;
					targetUser.markerCode = await allocateNextMarkerCode(
						this.userRepository.manager,
						instId!,
					);
				}

				targetUser = await this.userRepository.save(targetUser);
			} else {
				// Prevent crashing whole bulk import if email is already taken by another user
				let safeEmail = userItemDto.email;
				if (safeEmail) {
					const existingEmailUser = await this.userRepository.findOne({
						where: { email: safeEmail },
					});
					if (existingEmailUser) {
						const atIdx = safeEmail.lastIndexOf('@');
						if (atIdx > 0) {
							safeEmail = `${safeEmail.substring(0, atIdx)}_${userItemDto.code}${safeEmail.substring(atIdx)}`;
						} else {
							safeEmail = `${safeEmail}_${userItemDto.code}`;
						}
					}
				}

				// Extract CreateUserDto properties for the base user creation
				const baseUserDto: CreateUserDto = {
					name: userItemDto.name,
					lastName: userItemDto.lastName,
					email: safeEmail,
					code: userItemDto.code,
					document: userItemDto.document,
					documentType: userItemDto.documentType,
					password: userItemDto.password,
					exist: userItemDto.exist,
					instituteInvitation: userItemDto.instituteInvitation, // This will be undefined for bulk imports, which is fine
				};

				// Create the user using the base createUser logic
				targetUser = await this.createUser(baseUserDto, userLoged);

				// Now handle systemRol for the bulk user
				if (targetUser) {
					targetUser.rol = userItemDto.systemRol;
					if (
					isStudentRole(targetUser.rol) &&
					!targetUser.markerCode &&
					(targetUser.institute?.id || userLoged?.institute?.id)
				) {
					const instId =
						targetUser.institute?.id || userLoged?.institute?.id;
					targetUser.markerCode = await allocateNextMarkerCode(
						this.userRepository.manager,
						instId!,
					);
				}

				targetUser = await this.userRepository.save(targetUser);
				}
			}

			if (targetUser) {
				// Handle course assignment only if the user is a student and courseId is provided
				if (userItemDto.systemRol === 'student' && userItemDto.courseId) {
					const course = await this.courseRepository
						.findOneOrFail({
							where: { id: userItemDto.courseId },
						})
						.catch(() => {
							throw new NotFoundException(
								`Course with ID ${userItemDto.courseId} not found`,
							);
						});

					// Find existing course assignments
					const existingAssignments = await this.userToCourseRepository.find({
						where: { user: { id: targetUser.id } },
						relations: ['course'],
					});

					let assignmentUpdated = false;

					for (const assignment of existingAssignments) {
						if (assignment.course?.id === course.id) {
							assignment.active = true;
							assignment.year = new Date().getFullYear();
							await this.userToCourseRepository.save(assignment);
							assignmentUpdated = true;
						} else if (assignment.active) {
							assignment.active = false;
							await this.userToCourseRepository.save(assignment);
						}
					}

					if (!assignmentUpdated) {
						const userToCourse = this.userToCourseRepository.create({
							user: { id: targetUser.id },
							course: course, // Assign the fetched course entity
							rol: 'student', // Default to 'student' role for course assignment
							year: new Date().getFullYear(), // Assuming current year for assignment
							active: true,
						});
						await this.userToCourseRepository.save(userToCourse);
					}
					invalidateAllowedCoursesCache(targetUser.id);
				}
				delete targetUser.password;
			}
			createdUsers.push(targetUser);
		}
		return createdUsers;
	}

	async updateOwnProfile(
		userId: number,
		profileDto: UpdateProfileDto,
		loggedUser: User,
	): Promise<User> {
		const existingUser = await this.userRepository.findOne({
			where: { id: userId },
			relations: ['institute'],
		});
		if (!existingUser) {
			throw new NotFoundException('El usuario no existe');
		}

		const isStudentOrBasic =
			loggedUser.rol === Role.Student || loggedUser.rol === Role.User;

		if (isStudentOrBasic) {
			const attemptsNonPasswordChange =
				(profileDto.name !== undefined && profileDto.name !== existingUser.name) ||
				(profileDto.lastName !== undefined &&
					profileDto.lastName !== existingUser.lastName) ||
				(profileDto.email !== undefined &&
					profileDto.email !== existingUser.email) ||
				(profileDto.telephone !== undefined &&
					profileDto.telephone !== existingUser.telephone);

			if (attemptsNonPasswordChange) {
				throw new ForbiddenException(
					'Los estudiantes solo pueden modificar su contraseña',
				);
			}
		}

		if (profileDto.email && !isStudentOrBasic) {
			const sameEmail = await this.userRepository.findOne({
				where: { email: profileDto.email, id: Not(userId) },
			});
			if (sameEmail) {
				throw new BadRequestException(
					'Ya existe otro usuario registrado con este correo electrónico',
				);
			}
		}

		if (!isStudentOrBasic) {
			if (profileDto.name !== undefined) existingUser.name = profileDto.name;
			if (profileDto.lastName !== undefined)
				existingUser.lastName = profileDto.lastName;
			if (profileDto.email !== undefined) existingUser.email = profileDto.email;
			if (profileDto.telephone !== undefined)
				existingUser.telephone = profileDto.telephone;
		}
		if (profileDto.password) {
			existingUser.password = profileDto.password;
		}

		const saved = await this.userRepository.save(existingUser);
		invalidateUserCache(userId);
		delete (saved as any).password;
		return saved;
	}

	async changeOwnPassword(
		userId: number,
		dto: ChangePasswordDto,
	): Promise<{ message: string }> {
		const userWithPassword = await this.userRepository
			.createQueryBuilder('user')
			.addSelect('user.password')
			.where('user.id = :id', { id: userId })
			.getOne();

		if (!userWithPassword) {
			throw new NotFoundException('El usuario no existe');
		}

		const isCurrentValid = await compare(
			dto.currentPassword,
			userWithPassword.password,
		);
		if (!isCurrentValid) {
			throw new ForbiddenException('La contraseña actual es incorrecta');
		}

		userWithPassword.password = dto.newPassword;
		await this.userRepository.save(userWithPassword);
		invalidateUserCache(userId);
		return { message: 'Contraseña actualizada correctamente' };
	}

	async updateUser(
		id: number,
		userDto: UpdateUserDto,
		user: User,
	): Promise<User> {
		const isAdministrativeCaller =
			user.rol === Role.SuperAdmin ||
			user.rol === Role.Admin ||
			user.rol === Role.Director ||
			user.rol === Role.Coordinator;

		if (!isAdministrativeCaller) {
			throw new ForbiddenException(
				'No tienes permisos para actualizar usuarios; usa el endpoint de perfil (/users/me)',
			);
		}

		const existingUser = await this.userRepository.findOne({
			where: { id },
			relations: ['institute'],
		});
		if (!existingUser) {
			throw new NotFoundException('The user you want to update does not exist');
		}

		if (
			user.rol !== Role.SuperAdmin &&
			existingUser.institute?.id &&
			user.institute?.id &&
			existingUser.institute.id !== user.institute.id
		) {
			throw new ForbiddenException(
				'No puedes editar usuarios de otra institución',
			);
		}

		if (
			user.id !== existingUser.id &&
			user.rol !== Role.SuperAdmin &&
			getRoleLevel(existingUser.rol) >= getRoleLevel(user.rol)
		) {
			throw new ForbiddenException(
				'No tienes permisos para editar a un usuario con un rol igual o superior al tuyo',
			);
		}

		if (userDto.rol !== undefined && userDto.rol !== existingUser.rol) {
			if (user.id === existingUser.id) {
				throw new ForbiddenException('No puedes cambiar tu propio rol');
			}
			if (
				userDto.rol === Role.SuperAdmin &&
				user.rol !== Role.SuperAdmin
			) {
				throw new ForbiddenException(
					'Solo un SuperAdmin puede asignar el rol superadmin',
				);
			}
			if (
				user.rol !== Role.SuperAdmin &&
				getRoleLevel(userDto.rol) >= getRoleLevel(user.rol)
			) {
				throw new ForbiddenException(
					'No puedes asignar un rol igual o superior al tuyo',
				);
			}
		}

		const canEditDocument = isSchoolAdmin(user.rol);
		const numericCode =
			userDto.code !== undefined
				? this.toNumericCode(userDto.code)
				: undefined;
		const documentChanged =
			userDto.document !== undefined &&
			userDto.document.trim() !== (existingUser.document || '').trim();
		const documentTypeChanged =
			userDto.documentType !== undefined &&
			normalizeDocumentType(userDto.documentType) !==
				normalizeDocumentType(existingUser.documentType);
		const codeChanged =
			numericCode !== undefined && numericCode !== existingUser.code;

		if (
			!canEditDocument &&
			(documentChanged || documentTypeChanged || codeChanged)
		) {
			throw new ForbiddenException(
				'Solo el administrador de la institución puede modificar el documento de identidad o código',
			);
		}

		if (userDto.email) {
			const sameEmail = await this.userRepository.findOne({
				where: { email: userDto.email, id: Not(id) },
			});
			if (sameEmail) {
				throw new BadRequestException(
					'You cannot create two users with the same email',
				);
			}
		}

		if (canEditDocument && codeChanged && numericCode !== undefined) {
			const sameCode = await this.userRepository.findOne({
				where: { code: numericCode, id: Not(id) },
			});
			if (sameCode) {
				throw new BadRequestException(
					'You cannot create two users with the same code',
				);
			}
		}

		const codigoReasignacion = userDto.instituteInvitation
			? String(userDto.instituteInvitation).trim()
			: '';
		const dtoInvitacion = codigoReasignacion
			? {
					code: codigoReasignacion,
					scope: InvitationScope.InstituteReassign,
				}
			: null;

		let institute: Institute | null = null;
		if (dtoInvitacion) {
			const comprobado = await this.invitationsService.checkCode(
				dtoInvitacion,
				user,
			);
			if (!comprobado.valid || !comprobado.instituteId) {
				throw new BadRequestException('Invalid invitation');
			}
			institute = await this.instituteRepository.findOne({
				where: { id: comprobado.instituteId },
			});
		}

		const userToUpdate: User = await this.userRepository.preload({
			id: id,
			name: userDto.name,
			lastName: userDto.lastName,
			email: userDto.email,
			telephone: userDto.telephone,
			code: canEditDocument && userDto.code !== undefined ? numericCode : undefined,
			document:
				canEditDocument && userDto.document !== undefined
					? this.resolveDocument(userDto.document, userDto.code || '')
					: undefined,
			documentType:
				canEditDocument && userDto.documentType !== undefined
					? normalizeDocumentType(userDto.documentType)
					: undefined,
			rol: userDto.rol,
			password: userDto.password,
			exist: userDto.exist,
		});

		if (!userToUpdate) {
			throw new NotFoundException('The user you want to update does not exist');
		}

		if (institute) {
			userToUpdate.institute = institute;
			userToUpdate.markerCode = null;
		}
		const returnUser = await this.userRepository.manager.transaction(
			async (manager: EntityManager) => {
				if (isStudentRole(userToUpdate.rol) && !userToUpdate.markerCode) {
					const existing = await manager.getRepository(User).findOne({
						where: { id },
						relations: ['institute'],
					});
					const instId = institute?.id || existing?.institute?.id;
					if (instId) {
						userToUpdate.markerCode = await allocateNextMarkerCode(
							manager,
							instId,
						);
					}
				}
				const saved = await manager.getRepository(User).save(userToUpdate);
				if (dtoInvitacion) {
					await this.invitationsService.consumeOrFail(
						dtoInvitacion,
						user,
						manager,
					);
				}
				const instId = saved.institute?.id || existingUser.institute?.id;
				if (userDto.exist === false && instId) {
					await this.promoteSoleRemainingTeacherIfNeeded(manager, instId);
				}
				return saved;
			},
		);
		invalidateUserCache(id);
		delete returnUser.password;
		return returnUser;
	}

	/**
	 * Si al desactivar docentes queda un único docente activo en la institución
	 * y no es administrador, lo promueve automáticamente a `admin`.
	 */
	private async promoteSoleRemainingTeacherIfNeeded(
		manager: EntityManager,
		instituteId: number,
	): Promise<void> {
		const repo = manager.getRepository(User);
		const remaining = await repo.find({
			where: {
				institute: { id: instituteId },
				rol: In(TEACHER_ROLES),
				exist: true,
			},
		});
		if (
			remaining.length === 1 &&
			remaining[0].rol !== Role.Admin &&
			remaining[0].rol !== Role.SuperAdmin
		) {
			await repo.update(remaining[0].id, { rol: Role.Admin });
		}
	}

	/**
	 * Traspasa el rol de administrador a otro docente activo de la institución
	 * (iniciado únicamente desde un perfil admin/superadmin).
	 */
	async transferAdmin(
		targetUserId: number,
		actor: User,
		deactivateActor = true,
	): Promise<User> {
		if (actor.rol !== Role.Admin && actor.rol !== Role.SuperAdmin) {
			throw new ForbiddenException(
				'Solo un administrador puede traspasar el rol de administrador',
			);
		}
		if (actor.id === Number(targetUserId)) {
			throw new BadRequestException(
				'El usuario destino debe ser distinto al administrador actual',
			);
		}

		const target = await this.userRepository.findOne({
			where: { id: Number(targetUserId) },
			relations: ['institute'],
		});
		if (!target || !target.exist) {
			throw new NotFoundException('El docente destino no existe o está inactivo');
		}
		if (
			actor.rol !== Role.SuperAdmin &&
			target.institute?.id !== actor.institute?.id
		) {
			throw new ForbiddenException(
				'No puedes traspasar la administración a un usuario de otra institución',
			);
		}
		if (!TEACHER_ROLES.includes(String(target.rol || '').toLowerCase())) {
			throw new BadRequestException(
				'Solo se puede traspasar la administración a un docente o directivo activo',
			);
		}

		const updated = await this.userRepository.manager.transaction(
			async (manager: EntityManager) => {
				const repo = manager.getRepository(User);
				await repo.update(target.id, { rol: Role.Admin });
				if (actor.rol !== Role.SuperAdmin) {
					await repo.update(
						actor.id,
						deactivateActor ? { exist: false } : { rol: Role.Teacher },
					);
				}
				return repo.findOne({
					where: { id: target.id },
					relations: ['institute'],
				});
			},
		);
		if (updated) {
			invalidateUserCache(target.id);
			if (actor.rol !== Role.SuperAdmin) {
				invalidateUserCache(actor.id);
			}
			delete (updated as any).password;
		}
		return updated!;
	}

	async deleteUser(id: number): Promise<void> {
		const user: User = await this.userRepository
			.findOneOrFail({
				where: { id },
			})
			.catch(() => {
				throw new NotFoundException(
					'The user you want to delete does not exist',
				);
			});
		this.userRepository.remove(user);
		invalidateUserCache(id);
	}

	async getUserCourses(
		queryCourses: QueryUserCoursesDto,
		id: number,
	): Promise<UserToCourse[]> {
		if (id) {
			const assignments = await this.userToCourseRepository.find({
				where: {
					year: queryCourses.year,
					user: { id },
					active: queryCourses.active,
				},
				relations: ['course', 'course.courseAreas', 'course.courseAreas.area'],
			});

			const year =
				queryCourses.year !== undefined && queryCourses.year !== null
					? Number(queryCourses.year)
					: undefined;

			return assignments
				.filter((assignment) => Boolean(assignment.course))
				.map((assignment) => {
					const courseAreas = assignment.course?.courseAreas ?? [];
					const filtered = courseAreas.filter((ca) => {
						if (year === undefined || Number.isNaN(year)) {
							return ca.active !== false;
						}
						const startYear = ca.start_date
							? new Date(ca.start_date).getFullYear()
							: undefined;
						const endYear = ca.end_date
							? new Date(ca.end_date).getFullYear()
							: undefined;
						if (startYear !== undefined && year < startYear) return false;
						if (endYear !== undefined && year > endYear) return false;
						return true;
					});

					const seen = new Set<number>();
					assignment.course.courseAreas = filtered.filter((ca) => {
						const areaId = ca.area?.id;
						if (!areaId || seen.has(areaId)) return false;
						seen.add(areaId);
						return true;
					});

					return assignment;
				});
		} else {
			throw new ForbiddenException('userId is required');
		}
	}
	async getUserGroups(
		queryGroups: QueryUserGroupsDto,
		id: number,
	): Promise<UserToGroup[]> {
		if (id) {
			return await this.userToGroupsRepository.find({
				where: {
					active: queryGroups.active,

					user: { id },
				},
				relations: ['group', 'group.course'],
			});
		} else {
			throw new ForbiddenException('userId is required');
		}
	}
	async addUserToGroup(
		userToGroup: UserToGroupDto,
		userLoged: User,
	): Promise<UserToGroup> {
		// Fetch the group to get its associated course
		const group = await this.userToGroupsRepository.manager
			.findOneOrFail(Group, {
				where: { id: userToGroup.groupId },
				relations: ['course', 'course.institute'],
			})
			.catch(() => {
				throw new NotFoundException('Group not found');
			});

		let requiresAuthorizationCode = true;

		if (isGlobalAdmin(userLoged)) {
			requiresAuthorizationCode = false;
		} else if (userLoged?.rol === Role.Teacher) {
			// Check if the teacher is an admin of the course associated with the group
			const teacherCourseAdmin = await this.userToCourseRepository.findOne({
				where: {
					user: { id: userLoged.id },
					course: { id: group.course.id },
					rol: Role.Admin, // Assuming 'admin' is the role for course administrators
					active: true,
				},
			});
			if (teacherCourseAdmin) {
				requiresAuthorizationCode = false;
			}
		}

		const dtoGrupo = requiresAuthorizationCode
			? {
					code: String(userToGroup.code || '').trim(),
					scope: InvitationScope.GroupJoin,
					targetId: String(userToGroup.groupId),
					instituteId: group.course?.institute?.id,
				}
			: null;

		if (dtoGrupo) {
			const comprobado = await this.invitationsService.checkCode(
				dtoGrupo,
				userLoged,
			);
			if (!comprobado.valid) {
				throw new BadRequestException('Invalid autorization code');
			}
		}

		return this.userToGroupsRepository.manager.transaction(
			async (manager: EntityManager) => {
				const repository = manager.getRepository(UserToGroup);
				const actualGroup: UserToGroup = await repository.findOneBy({
					user: { id: userToGroup.userId },
					year: userToGroup.year,
					active: true,
				});

				const userToGroupSave: UserToGroup = repository.create({
					group: { id: userToGroup.groupId },
					user: { id: userToGroup.userId },
					year: userToGroup.year,
					active: true,
				});
				await repository.save(userToGroupSave);

				if (actualGroup) {
					actualGroup.active = false;
					await repository.save(actualGroup);
				}

				if (dtoGrupo) {
					await this.invitationsService.consumeOrFail(
						dtoGrupo,
						userLoged,
						manager,
					);
				}
				return userToGroupSave;
			},
		);
	}

	async deactivateUserAssignments(
		userId: number,
		assignmentTypes: AssignmentType[],
		enrollmentStatus?: EnrollmentStatus,
	): Promise<void> {
		if (assignmentTypes.includes(AssignmentType.COURSE)) {
			const assignments: UserToCourse[] =
				await this.userToCourseRepository.find({
					where: { user: { id: userId }, active: true },
				});
			for await (const assignment of assignments) {
				await this.userToCourseRepository.update(assignment.id, {
					active: false,
					...(enrollmentStatus ? { enrollmentStatus } : {}),
				});
			}
		}

		if (assignmentTypes.includes(AssignmentType.GROUP)) {
			const groupAssignments: UserToGroup[] =
				await this.userToGroupsRepository.find({
					where: { user: { id: userId }, active: true },
				});
			for await (const assignment of groupAssignments) {
				await this.userToGroupsRepository.update(assignment.id, {
					active: false,
				});
			}
		}
	}

	async getGuardianStudents(guardianId: number) {
		const links = await this.userGuardianRepository.find({
			where: { guardian: { id: guardianId }, active: true },
			relations: ['student', 'student.institute'],
		});
		const results = [];
		for (const link of links) {
			if (!link.student) continue;
			const courses = await this.userToCourseRepository.find({
				where: { user: { id: link.student.id }, active: true },
				relations: ['course', 'course.sede', 'course.educationGradeLevel'],
				order: { year: 'DESC' },
			});
			results.push({
				id: link.id,
				relationship: link.relationship,
				student: link.student,
				courses,
			});
		}
		return results;
	}

	async getStudentGuardians(studentId: number) {
		return this.userGuardianRepository.find({
			where: { student: { id: studentId }, active: true },
			relations: ['guardian'],
		});
	}

	async linkGuardianToStudent(
		studentId: number,
		guardianId: number,
		relationship = 'Acudiente',
		userLoged?: User,
	) {
		const student = await this.userRepository.findOne({
			where: { id: studentId },
			relations: ['institute'],
		});
		const guardian = await this.userRepository.findOne({
			where: { id: guardianId },
			relations: ['institute'],
		});
		if (!student || !guardian) {
			throw new NotFoundException('Usuario no encontrado');
		}
		if (
			userLoged &&
			!isGlobalAdmin(userLoged) &&
			(userLoged.institute?.id !== student.institute?.id ||
				userLoged.institute?.id !== guardian.institute?.id)
		) {
			throw new ForbiddenException('No autorizado para vincular usuarios de otra institución');
		}
		const existing = await this.userGuardianRepository.findOne({
			where: { student: { id: studentId }, guardian: { id: guardianId } },
		});
		if (existing) {
			existing.active = true;
			existing.relationship = relationship || existing.relationship || 'Acudiente';
			return this.userGuardianRepository.save(existing);
		}
		const created = this.userGuardianRepository.create({
			student,
			guardian,
			relationship: relationship || 'Acudiente',
			active: true,
		});
		return this.userGuardianRepository.save(created);
	}

	async unlinkGuardianFromStudent(studentId: number, guardianId: number) {
		const link = await this.userGuardianRepository.findOne({
			where: { student: { id: studentId }, guardian: { id: guardianId }, active: true },
		});
		if (!link) throw new NotFoundException('Vínculo de acudiente no encontrado');
		link.active = false;
		await this.userGuardianRepository.save(link);
	}
}
