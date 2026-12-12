import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EstadoCaso, Observation, TipoObservacion } from './observation.entity';
import { ObservationDescargo } from './descargo.entity';
import {
	CloseObservationDto,
	CreateObservationDto,
	QueryObservationDto,
	SaveDescargoDto,
	UpdateObservationDto,
} from './dto/observations.dto';
import { Area } from '../areas/area.entity';
import { Course } from '../courses/course.entity';
import { User } from '../users/user.entity';
import { UserGuardian } from '../users/user-guardian.entity';
import { Role } from '../auth/roles.decorator';
import { Invitation } from '../invitations/invitation.entity';
import { InvitationsService } from '../invitations/invitations.service';
import { InvitationScope } from '../invitations/invitation-scopes';

const STAFF_ROLES: string[] = [
	Role.SuperAdmin,
	Role.Admin,
	Role.Director,
	Role.Coordinator,
	Role.Teacher,
];
const MANAGER_ROLES: string[] = [
	Role.SuperAdmin,
	Role.Admin,
	Role.Director,
	Role.Coordinator,
];
const STUDENT_ROLES: string[] = [Role.Student, Role.User];

@Injectable()
export class ObservationsService {
	constructor(
		@InjectRepository(Observation)
		private readonly observationRepo: Repository<Observation>,
		@InjectRepository(ObservationDescargo)
		private readonly descargoRepo: Repository<ObservationDescargo>,
		@InjectRepository(User)
		private readonly userRepo: Repository<User>,
		@InjectRepository(UserGuardian)
		private readonly userGuardianRepo: Repository<UserGuardian>,
		@InjectRepository(Course)
		private readonly courseRepo: Repository<Course>,
		@InjectRepository(Area)
		private readonly areaRepo: Repository<Area>,
		@InjectRepository(Invitation)
		private readonly invitationRepo: Repository<Invitation>,
		private readonly invitationsService: InvitationsService,
	) {}

	private relations(): string[] {
		return [
			'estudiante',
			'curso',
			'curso.institute',
			'area',
			'autor',
			'descargo',
			'descargo.respondedBy',
		];
	}

	private rol(user: User): string {
		return String(user?.rol || '').trim().toLowerCase();
	}

	private assertStaff(user: User): void {
		if (!STAFF_ROLES.includes(this.rol(user))) {
			throw new ForbiddenException('No tienes permiso para esta acción');
		}
	}

	private assertCanEdit(observation: Observation, user: User): void {
		if (MANAGER_ROLES.includes(this.rol(user))) return;
		if (!observation.autor || observation.autor.id !== user.id) {
			throw new ForbiddenException(
				'Solo puedes editar tus propias observaciones',
			);
		}
	}

	private esStaff(user: User): boolean {
		return STAFF_ROLES.includes(this.rol(user));
	}

	private esEstudiante(user: User): boolean {
		return STUDENT_ROLES.includes(this.rol(user));
	}

	private async validarCodigoAutorizacion(
		dto: SaveDescargoDto,
		observation: Observation,
		user: User,
	): Promise<{ code: string; instituteId?: number; targetId: string }> {
		const code = String(dto.authCode || '').trim();
		if (!code) {
			throw new BadRequestException(
				'El descargo ya fue registrado. Para corregirlo necesitas un código de autorización del docente.',
			);
		}

		const instituteId =
			observation.curso?.institute?.id ?? user.institute?.id;
		const targetId = String(observation.id);
		const comprobado = await this.invitationsService.checkCode(
			{
				code,
				scope: InvitationScope.ObservationAppeal,
				instituteId,
				targetId,
			},
			user,
		);
		if (!comprobado.valid) {
			throw new BadRequestException(
				'El código de autorización no es válido, ha expirado, ya fue usado o no corresponde a esta institución.',
			);
		}

		return { code, instituteId, targetId };
	}

	async findAll(
		query: QueryObservationDto,
		user: User,
	): Promise<Observation[]> {
		const qb = this.observationRepo
			.createQueryBuilder('o')
			.leftJoinAndSelect('o.estudiante', 'estudiante')
			.leftJoinAndSelect('o.curso', 'curso')
			.leftJoinAndSelect('curso.institute', 'institute')
			.leftJoinAndSelect('o.area', 'area')
			.leftJoinAndSelect('o.autor', 'autor')
			.leftJoinAndSelect('o.descargo', 'descargo')
			.leftJoinAndSelect('descargo.respondedBy', 'respondedBy')
			.orderBy('o.fecha', 'DESC')
			.addOrderBy('o.createdAt', 'DESC');

		if (this.esEstudiante(user)) {
			qb.andWhere('estudiante.id = :studentId', { studentId: user.id });
		} else if (user.rol === Role.Guardian) {
			const links = await this.userGuardianRepo.find({
				where: { guardian: { id: user.id }, active: true },
				relations: ['student'],
			});
			const studentIds = links.map((l) => l.student?.id).filter(Boolean);
			if (!studentIds.length) return [];
			qb.andWhere('estudiante.id IN (:...studentIds)', { studentIds });
		} else if (user.institute?.id) {
			qb.andWhere('institute.id = :instituteId', {
				instituteId: user.institute.id,
			});
		}

		if (query.cursoId) {
			qb.andWhere('curso.id = :cursoId', { cursoId: Number(query.cursoId) });
		}
		if (query.estudianteId && !this.esEstudiante(user)) {
			qb.andWhere('estudiante.id = :estudianteId', {
				estudianteId: Number(query.estudianteId),
			});
		}
		if (query.areaId) {
			qb.andWhere('area.id = :areaId', { areaId: Number(query.areaId) });
		}
		if (query.autorId) {
			qb.andWhere('autor.id = :autorId', { autorId: Number(query.autorId) });
		}
		if (query.fecha) {
			qb.andWhere('o.fecha = :fecha', { fecha: query.fecha });
		}
		if (query.estado) {
			qb.andWhere('o.estado = :estado', { estado: query.estado });
		}
		if (query.tipo) {
			qb.andWhere('o.tipo = :tipo', { tipo: query.tipo });
		}
		if (query.texto) {
			qb.andWhere(
				'(LOWER(o.texto) LIKE :texto OR LOWER(COALESCE(o.seguimiento, \'\')) LIKE :texto OR LOWER(COALESCE(descargo.compromisos, \'\')) LIKE :texto)',
				{ texto: `%${query.texto.toLowerCase()}%` },
			);
		}

		return qb.getMany();
	}

	async findOne(id: number, user: User): Promise<Observation> {
		const observation = await this.observationRepo.findOne({
			where: { id },
			relations: this.relations(),
		});
		if (!observation) {
			throw new NotFoundException('Observación no encontrada');
		}

		if (this.esEstudiante(user)) {
			if (observation.estudiante?.id !== user.id) {
				throw new ForbiddenException('No puedes ver esta observación');
			}
		} else if (user.rol === Role.Guardian) {
			const link = await this.userGuardianRepo.findOne({
				where: {
					guardian: { id: user.id },
					student: { id: observation.estudiante?.id },
					active: true,
				},
			});
			if (!link) {
				throw new ForbiddenException('No puedes ver esta observación');
			}
		} else if (
			user.rol !== Role.SuperAdmin &&
			user.institute?.id &&
			observation.curso?.institute?.id !== user.institute.id
		) {
			throw new ForbiddenException('No puedes ver esta observación');
		}

		return observation;
	}

	async create(
		dto: CreateObservationDto,
		user: User,
	): Promise<Observation> {
		this.assertStaff(user);

		const estudiante = await this.userRepo.findOne({
			where: { id: dto.estudianteId },
		});
		if (!estudiante) {
			throw new NotFoundException('Estudiante no encontrado');
		}
		const curso = await this.courseRepo.findOne({
			where: { id: dto.cursoId },
			relations: ['institute'],
		});
		if (!curso) {
			throw new NotFoundException('Curso no encontrado');
		}
		const area = dto.areaId
			? await this.areaRepo.findOne({ where: { id: dto.areaId } })
			: null;
		if (dto.areaId && !area) {
			throw new NotFoundException('Área no encontrada');
		}

		const tipo = dto.tipo ?? TipoObservacion.CONVIVENCIA;
		const observation = this.observationRepo.create({
			fecha: dto.fecha,
			texto: dto.texto,
			tipo,
			accionesPedagogicas: dto.accionesPedagogicas ?? null,
			seguimiento: dto.seguimiento ?? null,
			resultadoObtenido: null,
			estado:
				tipo === TipoObservacion.POSITIVA
					? EstadoCaso.CERRADO
					: EstadoCaso.ABIERTO,
			estudiante,
			curso,
			area,
			autor: user,
		});
		const saved = await this.observationRepo.save(observation);
		return this.findOne(saved.id, user);
	}

	async update(
		id: number,
		dto: UpdateObservationDto,
		user: User,
	): Promise<Observation> {
		this.assertStaff(user);
		const observation = await this.findOne(id, user);
		this.assertCanEdit(observation, user);

		if (observation.estado === EstadoCaso.CERRADO) {
			throw new BadRequestException(
				'El caso está cerrado. Usa el cierre para actualizar el resultado.',
			);
		}
		if (dto.estado === EstadoCaso.CERRADO) {
			throw new BadRequestException(
				'Para cerrar usa el endpoint de cierre y registra el resultado obtenido.',
			);
		}

		if (dto.fecha !== undefined) observation.fecha = dto.fecha;
		if (dto.texto !== undefined) observation.texto = dto.texto;
		if (dto.accionesPedagogicas !== undefined) {
			observation.accionesPedagogicas = dto.accionesPedagogicas;
		}
		if (dto.seguimiento !== undefined) {
			observation.seguimiento = dto.seguimiento;
		}
		if (dto.estado !== undefined) observation.estado = dto.estado;
		if (dto.areaId !== undefined) {
			observation.area = dto.areaId
				? await this.areaRepo.findOne({ where: { id: dto.areaId } })
				: null;
		}
		if (dto.estudianteId !== undefined) {
			const estudiante = await this.userRepo.findOne({
				where: { id: dto.estudianteId },
			});
			if (!estudiante) {
				throw new NotFoundException('Estudiante no encontrado');
			}
			observation.estudiante = estudiante;
		}
		if (dto.cursoId !== undefined) {
			const curso = await this.courseRepo.findOne({
				where: { id: dto.cursoId },
			});
			if (!curso) {
				throw new NotFoundException('Curso no encontrado');
			}
			observation.curso = curso;
		}

		await this.observationRepo.save(observation);
		return this.findOne(id, user);
	}

	async saveDescargo(
		id: number,
		dto: SaveDescargoDto,
		user: User,
	): Promise<Observation> {
		const staff = this.esStaff(user);
		if (!staff && !this.esEstudiante(user)) {
			throw new ForbiddenException('No tienes permiso para esta acción');
		}

		const observation = await this.findOne(id, user);
		if (staff) {
			this.assertCanEdit(observation, user);
		}

		if (observation.tipo === TipoObservacion.POSITIVA) {
			throw new BadRequestException(
				'Las observaciones positivas no requieren descargos ni compromisos',
			);
		}
		if (observation.estado === EstadoCaso.CERRADO) {
			throw new BadRequestException(
				'No se permiten descargos después de cerrar el caso',
			);
		}

		const descargoYaRegistrado = Boolean(observation.descargo);
		const codigoAutorizacion = !staff && descargoYaRegistrado
			? await this.validarCodigoAutorizacion(dto, observation, user)
			: null;

		let descargo = observation.descargo;
		if (!descargo) {
			descargo = this.descargoRepo.create({
				observacion: observation,
				respondedBy: user,
			});
		}
		if (dto.texto !== undefined) descargo.texto = dto.texto;
		if (dto.compromisos !== undefined) {
			descargo.compromisos = dto.compromisos;
		}
		if (dto.fechaRespuesta !== undefined) {
			descargo.fechaRespuesta = dto.fechaRespuesta;
		}
		descargo.respondedBy = user;

		await this.descargoRepo.manager.transaction(async (manager) => {
			await manager.getRepository(ObservationDescargo).save(descargo);
			if (codigoAutorizacion) {
				await this.invitationsService.consumeOrFail(
					{
						code: codigoAutorizacion.code,
						scope: InvitationScope.ObservationAppeal,
						instituteId: codigoAutorizacion.instituteId,
						targetId: codigoAutorizacion.targetId,
					},
					user,
					manager,
				);
			}
		});
		return this.findOne(id, user);
	}

	async close(
		id: number,
		dto: CloseObservationDto,
		user: User,
	): Promise<Observation> {
		this.assertStaff(user);
		const observation = await this.findOne(id, user);
		this.assertCanEdit(observation, user);

		if (observation.tipo === TipoObservacion.POSITIVA) {
			return observation;
		}

		const resultado = String(dto.resultadoObtenido || '').trim();
		if (!resultado) {
			throw new BadRequestException(
				'Para cerrar el caso debes registrar el Resultado obtenido',
			);
		}

		observation.resultadoObtenido = resultado;
		observation.estado = EstadoCaso.CERRADO;
		await this.observationRepo.save(observation);
		return this.findOne(id, user);
	}
}
