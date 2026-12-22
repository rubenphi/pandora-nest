import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
} from '@nestjs/common';
import { UsersService } from 'src/modules/users/users.service';
import { User } from '../users/user.entity';
import { compare } from 'bcryptjs';
import { JwtService } from '@nestjs/jwt';
import { Payload } from 'src/common/interfaces/payload.interface';
import { DataSource } from 'typeorm';
import { RegisterInstituteDto } from './dto';
import { Role } from './roles.decorator';
import { Institute } from '../institutes/institute.entity';
import { Period } from '../periods/period.entity';
import { Course } from '../courses/course.entity';
import { Area } from '../areas/area.entity';
import { CourseArea } from '../courses/course-area.entity';
import { CourseAreaTeacher } from '../courses/course-area-teacher.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { normalizeDocumentType } from 'src/common/vars/document-types';
import { Sede } from '../sedes/sede.entity';
import { runInsideSyncApply } from '../sync/sync.context';

@Injectable()
export class AuthService {
	private readonly logger = new Logger(AuthService.name);

	constructor(
		private readonly userService: UsersService,
		private readonly jwtservice: JwtService,
		private readonly dataSource: DataSource,
	) {}
	async validateUser(code: string, password: string): Promise<User | null> {
		const cleanCode = (code || '').trim();
		const cleanPassword = (password || '').trim();
		const candidates =
			await this.userService.getUsersByLoginIdentifier(cleanCode);

		if (candidates.length > 0) {
			for (const candidate of candidates) {
				if (
					candidate.password &&
					(await compare(cleanPassword, candidate.password))
				) {
					return candidate;
				}
			}
		}

		return this.tryCloudFallbackLogin(cleanCode, cleanPassword);
	}

	private async tryCloudFallbackLogin(
		cleanCode: string,
		cleanPassword: string,
	): Promise<User | null> {
		const dbType = (process.env.DB_TYPE || 'sqlite').toLowerCase();
		if (dbType !== 'sqlite') {
			return null;
		}

		const cloudUrl = (
			process.env.CLOUD_SYNC_URL ||
			'https://pandora-backend-1020590110632.us-central1.run.app'
		)
			.trim()
			.replace(/\/+$/, '');
		if (!cloudUrl) {
			return null;
		}

		try {
			const resp = await fetch(`${cloudUrl}/auth/login`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code: cleanCode, password: cleanPassword }),
				signal: AbortSignal.timeout(15000),
			});
			if (!resp.ok) {
				this.logger.warn(
					`[AuthService] Respaldo de login en nube respondió HTTP ${resp.status} para "${cleanCode}"`,
				);
				return null;
			}

			const payload: any = await resp.json();
			const remoteUser = payload?.userLoged;
			if (!remoteUser?.id || !remoteUser?.code) {
				return null;
			}

			let restoredUser: User | null = null;
			await runInsideSyncApply(async () => {
				const instRepo = this.dataSource.getRepository(Institute);
				const userRepo = this.dataSource.getRepository(User);

				let localInstitute: Institute | null = null;
				const remoteInst = remoteUser.institute;
				if (remoteInst?.id) {
					if (remoteInst.syncUuid) {
						localInstitute = await instRepo.findOne({
							where: { syncUuid: remoteInst.syncUuid },
						});
					}
					if (!localInstitute) {
						localInstitute = await instRepo.findOne({
							where: { id: Number(remoteInst.id) },
						});
					}
					if (!localInstitute) {
						localInstitute = instRepo.create({
							id: Number(remoteInst.id),
							name: remoteInst.name || 'Institución',
							exist: true,
							syncUuid: remoteInst.syncUuid || undefined,
							originDeviceId: 'cloud_restore',
						});
					} else {
						localInstitute.name = remoteInst.name || localInstitute.name;
						localInstitute.originDeviceId = 'cloud_restore';
						if (remoteInst.syncUuid && !localInstitute.syncUuid) {
							localInstitute.syncUuid = remoteInst.syncUuid;
						}
					}
					localInstitute = await instRepo.save(localInstitute);
				}

				const newUser = userRepo.create({
					name: remoteUser.name || '',
					lastName: remoteUser.lastName || '',
					email: remoteUser.email || null,
					code: Number(remoteUser.code) || 0,
					document: remoteUser.document || String(remoteUser.code),
					documentType: normalizeDocumentType(remoteUser.documentType),
					telephone: remoteUser.telephone || null,
					password: cleanPassword,
					rol: remoteUser.rol,
					exist: remoteUser.exist ?? true,
					syncUuid: remoteUser.syncUuid || undefined,
					institute: localInstitute || undefined,
				});
				const saved = await userRepo.save(newUser);
				await this.dataSource
					.query('DELETE FROM sync_outbox WHERE syncedAt IS NULL')
					.catch(() => null);
				restoredUser = await userRepo.findOne({
					where: { id: saved.id },
					relations: ['institute'],
				});
			}, 'cloud_restore');

			if (restoredUser) {
				(restoredUser as any)._restoredFromCloud = true;
				if (remoteUser.accessToken) {
					(restoredUser as any)._cloudAccessToken = remoteUser.accessToken;
				}
			}
			return restoredUser;
		} catch (err: any) {
			this.logger.warn(
				`[AuthService] Respaldo de login en nube no disponible: ${err?.message || err}`,
			);
			return null;
		}
	}

	async login(user: User) {
		const restoredFromCloud = Boolean((user as any)._restoredFromCloud);
		const cloudAccessToken = (user as any)._cloudAccessToken || null;
		delete (user as any)._restoredFromCloud;
		delete (user as any)._cloudAccessToken;
		delete user.password;

		const payload: Payload = { sub: user.id };

		return {
			...user,
			...(restoredFromCloud ? { restoredFromCloud: true } : {}),
			...(cloudAccessToken ? { cloudAccessToken } : {}),
			accessToken: this.jwtservice.sign(payload),
		};
	}

	async switchInstitute(actor: User, targetInstituteId?: number | null) {
		if (actor?.rol !== Role.SuperAdmin) {
			throw new ForbiddenException(
				'Solo un SuperAdmin puede cambiar de contexto institucional',
			);
		}
		const freshUser = await this.userService.getUser(actor.id);
		const homeInstituteId = freshUser?.institute?.id
			? Number(freshUser.institute.id)
			: null;

		const resolvedId =
			targetInstituteId !== undefined &&
			targetInstituteId !== null &&
			Number(targetInstituteId) > 0
				? Number(targetInstituteId)
				: homeInstituteId;

		if (!resolvedId) {
			throw new BadRequestException(
				'No se pudo determinar la institución destino',
			);
		}

		const instRepo = this.dataSource.getRepository(Institute);
		const courseRepo = this.dataSource.getRepository(Course);
		const periodRepo = this.dataSource.getRepository(Period);

		const targetInstitute = await instRepo.findOne({
			where: { id: resolvedId },
		});
		if (!targetInstitute) {
			throw new NotFoundException('La institución seleccionada no existe');
		}

		const payload: Payload =
			homeInstituteId && resolvedId === homeInstituteId
				? { sub: freshUser.id }
				: { sub: freshUser.id, instituteId: resolvedId };

		const [courses, periods] = await Promise.all([
			courseRepo.find({
				where: { institute: { id: resolvedId }, exist: true },
				relations: ['courseAreas', 'courseAreas.area'],
			}),
			periodRepo.find({
				where: { institute: { id: resolvedId }, exist: true },
				order: { id: 'ASC' },
			}),
		]);

		return {
			accessToken: this.jwtservice.sign(payload),
			institute: {
				id: targetInstitute.id,
				name: targetInstitute.name,
				nameOrder: targetInstitute.nameOrder,
				exist: targetInstitute.exist,
			},
			courses: courses.map((c) => ({
				id: c.id,
				name: c.name,
				courseAreas: c.courseAreas || [],
			})),
			periods: periods.map((p) => ({
				id: p.id,
				name: p.name,
			})),
			isDefaultInstitute: Boolean(homeInstituteId && resolvedId === homeInstituteId),
		};
	}

	async registerInstitute(dto: RegisterInstituteDto) {
		const cleanPeriods = dto.periods.map((p) => p.trim()).filter(Boolean);
		const cleanAreas = dto.areas.map((a) => a.trim()).filter(Boolean);

		if (cleanPeriods.length === 0) {
			throw new BadRequestException('Debe ingresar al menos un periodo.');
		}
		if (cleanAreas.length === 0) {
			throw new BadRequestException('Debe ingresar al menos una asignatura.');
		}

		const createdUser = await this.dataSource.transaction(async (manager) => {
			const cleanEmail = dto.user.email?.trim() || null;
			const cleanCode = dto.user.code.trim();

			if (cleanEmail) {
				const sameEmail = await manager.findOne(User, {
					where: { email: cleanEmail },
				});
				if (sameEmail) {
					throw new BadRequestException(
						'You cannot create two users with the same email',
					);
				}
			}

			const numericCode = Number(String(cleanCode).replace(/\D+/g, '')) || 0;
			const sameCode = await manager.findOne(User, {
				where: { code: numericCode },
			});
			if (sameCode) {
				throw new BadRequestException(
					'You cannot create two users with the same code',
				);
			}

			const userEntity = manager.create(User, {
				name: dto.user.name.trim(),
				lastName: dto.user.lastName.trim(),
				email: cleanEmail,
				code: numericCode,
				document: dto.user.document?.trim() || cleanCode,
				documentType: normalizeDocumentType(dto.user.documentType),
				telephone: dto.user.telephone?.trim() || null,
				password: dto.user.password,
				rol: Role.Director,
				exist: true,
			});
			const savedUser = await manager.save(User, userEntity);

			const instituteEntity = manager.create(Institute, {
				name: dto.institute.name.trim(),
				exist: true,
				owner: savedUser,
			});
			const savedInstitute = await manager.save(Institute, instituteEntity);

			const sedeName = dto.sede?.name?.trim();
			const daneCode = dto.sede?.daneCode?.trim();
			if (!sedeName || !daneCode) {
				throw new BadRequestException(
					'Debe ingresar la sede inicial y su código DANE.',
				);
			}
			const sedeEntity = manager.create(Sede, {
				name: sedeName,
				daneCode,
				institute: savedInstitute,
				exist: true,
			});
			const savedSede = await manager.save(Sede, sedeEntity);

			await manager.update(User, savedUser.id, {
				institute: savedInstitute,
			});
			savedUser.institute = savedInstitute;

			for (const periodName of cleanPeriods) {
				const periodEntity = manager.create(Period, {
					name: periodName,
					institute: savedInstitute,
					exist: true,
				});
				await manager.save(Period, periodEntity);
			}

			const courseEntity = manager.create(Course, {
				name: dto.course.name.trim(),
				institute: savedInstitute,
				sede: savedSede,
				exist: true,
			});
			const savedCourse = await manager.save(Course, courseEntity);

			const userToCourseEntity = manager.create(UserToCourse, {
				year: new Date().getFullYear(),
				rol: Role.DirectorCurso,
				active: true,
				course: savedCourse,
				user: savedUser,
			});
			await manager.save(UserToCourse, userToCourseEntity);

			const startDate = new Date();
			for (const areaName of cleanAreas) {
				const areaEntity = manager.create(Area, {
					name: areaName,
					institute: savedInstitute,
					exist: true,
				});
				const savedArea = await manager.save(Area, areaEntity);

				const courseAreaEntity = manager.create(CourseArea, {
					course: savedCourse,
					area: savedArea,
					start_date: startDate,
					active: true,
				});
				await manager.save(CourseArea, courseAreaEntity);

				const courseAreaTeacherEntity = manager.create(CourseAreaTeacher, {
					course: savedCourse,
					area: savedArea,
					teacher: savedUser,
					active: true,
				});
				await manager.save(CourseAreaTeacher, courseAreaTeacherEntity);
			}

			return savedUser;
		});

		return this.login(createdUser);
	}
}
