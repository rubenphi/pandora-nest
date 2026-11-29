import {
	BadRequestException,
	ForbiddenException,
} from '@nestjs/common';
import { ObservationsService } from './observations.service';
import {
	EstadoCaso,
	Observation,
	TipoObservacion,
} from './observation.entity';
import { Role } from '../auth/roles.decorator';
import { User } from '../users/user.entity';
import { ObservationDescargo } from './descargo.entity';
import { InvitationsService } from '../invitations/invitations.service';

describe('ObservationsService', () => {
	const profesor = {
		id: 1,
		rol: Role.Teacher,
		institute: { id: 1 },
	} as User;
	const coordinador = {
		id: 3,
		rol: Role.Coordinator,
		institute: { id: 1 },
	} as User;
	const estudiante = {
		id: 2,
		rol: Role.Student,
		institute: { id: 1 },
	} as User;
	const usuarioEstudiante = {
		id: 2,
		rol: Role.User,
		institute: { id: 1 },
	} as User;

	let observation: Observation;
	let observationRepo: any;
	let descargoRepo: any;
	let userRepo: any;
	let courseRepo: any;
	let areaRepo: any;
	let invitationRepo: any;
	let invitationsService: any;
	let service: ObservationsService;

	beforeEach(() => {
		observation = {
			id: 1,
			fecha: '2026-11-29',
			texto: 'Observación de prueba',
			tipo: TipoObservacion.CONVIVENCIA,
			accionesPedagogicas: null,
			seguimiento: null,
			estado: EstadoCaso.ABIERTO,
			resultadoObtenido: null,
			autor: { id: 1 } as User,
			estudiante: { id: 2 } as User,
			curso: { institute: { id: 1 } },
			descargo: null,
		} as Observation;

		observationRepo = {
			findOne: jest.fn().mockImplementation(async () => observation),
			save: jest.fn().mockImplementation(async (entity) => entity),
			create: jest.fn().mockImplementation((entity) => entity),
		};
		const manager: any = {
			getRepository: jest.fn((entity: unknown) =>
				entity === ObservationDescargo ? descargoRepo : observationRepo,
			),
			transaction: jest.fn(async (cb: (em: any) => unknown) => cb(manager)),
		};
		descargoRepo = {
			save: jest.fn().mockImplementation(async (entity) => entity),
			create: jest.fn().mockImplementation((entity) => entity),
			manager,
		};
		userRepo = {
			findOne: jest.fn().mockImplementation(async () => observation.estudiante),
		};
		courseRepo = {
			findOne: jest.fn().mockImplementation(async () => observation.curso),
		};
		areaRepo = { findOne: jest.fn() };
		invitationRepo = {
			findOne: jest.fn().mockResolvedValue(null),
			save: jest.fn().mockImplementation(async (entity) => entity),
		};
		invitationsService = {
			checkCode: jest.fn().mockResolvedValue({ valid: true }),
			consumeOrFail: jest.fn().mockResolvedValue(undefined),
		};
		service = new ObservationsService(
			observationRepo,
			descargoRepo,
			userRepo,
			courseRepo,
			areaRepo,
			invitationRepo,
			invitationsService,
		);
	});

	it('no permite cerrar sin resultado obtenido', async () => {
		await expect(
			service.close(1, { resultadoObtenido: '   ' }, profesor),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(observationRepo.save).not.toHaveBeenCalled();
	});

	it('cierra el caso cuando se registra el resultado obtenido', async () => {
		const result = await service.close(
			1,
			{ resultadoObtenido: 'Cumplió el compromiso' },
			profesor,
		);
		expect(result.estado).toBe(EstadoCaso.CERRADO);
		expect(result.resultadoObtenido).toBe('Cumplió el compromiso');
		expect(observationRepo.save).toHaveBeenCalledTimes(1);
	});

	it('registra una observación positiva cerrada y sin resultado', async () => {
		await service.create(
			{
				fecha: '2026-11-29',
				texto: 'Excelente participación en el periodo',
				tipo: TipoObservacion.POSITIVA,
				estudianteId: 2,
				cursoId: 1,
			},
			profesor,
		);
		const creada = observationRepo.create.mock.calls[0][0];
		expect(creada.tipo).toBe(TipoObservacion.POSITIVA);
		expect(creada.estado).toBe(EstadoCaso.CERRADO);
		expect(creada.resultadoObtenido).toBeNull();
		expect(descargoRepo.save).not.toHaveBeenCalled();
	});

	it('mantiene abierta una observación de convivencia por defecto', async () => {
		await service.create(
			{
				fecha: '2026-11-29',
				texto: 'Observación de convivencia',
				estudianteId: 2,
				cursoId: 1,
			},
			profesor,
		);
		const creada = observationRepo.create.mock.calls[0][0];
		expect(creada.tipo).toBe(TipoObservacion.CONVIVENCIA);
		expect(creada.estado).toBe(EstadoCaso.ABIERTO);
	});

	it('rechaza descargos en observaciones positivas', async () => {
		observation.tipo = TipoObservacion.POSITIVA;
		await expect(
			service.saveDescargo(1, { texto: 'No debería guardarse' }, estudiante),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(descargoRepo.save).not.toHaveBeenCalled();
	});

	it('no permite a un docente editar una observación ajena', async () => {
		observation.autor = { id: 99 } as User;
		await expect(
			service.update(1, { texto: 'Cambio' }, profesor),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(observationRepo.save).not.toHaveBeenCalled();
	});

	it('permite al coordinador editar una observación ajena', async () => {
		observation.autor = { id: 99 } as User;
		const result = await service.update(
			1,
			{ texto: 'Cambio del coordinador' },
			coordinador,
		);
		expect(result.texto).toBe('Cambio del coordinador');
		expect(observationRepo.save).toHaveBeenCalledTimes(1);
	});

	it('no permite descargos después de cerrar el caso', async () => {
		observation.estado = EstadoCaso.CERRADO;
		await expect(
			service.saveDescargo(1, { texto: 'Descargo' }, estudiante),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(descargoRepo.save).not.toHaveBeenCalled();
	});

	it('permite al estudiante registrar descargos mientras el caso está abierto', async () => {
		await service.saveDescargo(
			1,
			{ texto: 'Mi versión', compromisos: 'Cumpliré el acuerdo' },
			estudiante,
		);
		const descargoGuardado = descargoRepo.save.mock.calls[0][0];
		expect(descargoGuardado.texto).toBe('Mi versión');
		expect(descargoGuardado.compromisos).toBe('Cumpliré el acuerdo');
		expect(descargoRepo.save).toHaveBeenCalledTimes(1);
	});

	it('permite responder a un usuario con rol genérico de estudiante', async () => {
		await service.saveDescargo(
			1,
			{ texto: 'Mi versión como usuario' },
			usuarioEstudiante,
		);
		expect(descargoRepo.save).toHaveBeenCalledTimes(1);
	});

	it('permite al docente añadir un descargo en nombre del estudiante', async () => {
		await service.saveDescargo(
			1,
			{
				texto: 'Descargo escrito por el docente',
				compromisos: 'Compromiso acordado en clase',
				fechaRespuesta: '2026-11-29',
			},
			profesor,
		);
		const descargoGuardado = descargoRepo.save.mock.calls[0][0];
		expect(descargoGuardado.texto).toBe('Descargo escrito por el docente');
		expect(descargoGuardado.respondedBy.id).toBe(profesor.id);
		expect(invitationsService.checkCode).not.toHaveBeenCalled();
	});

	it('permite al docente corregir un descargo existente sin código', async () => {
		observation.descargo = {
			id: 9,
			texto: 'Versión anterior',
			compromisos: null,
		} as any;
		await service.saveDescargo(1, { texto: 'Versión corregida' }, profesor);
		expect(descargoRepo.save).toHaveBeenCalledTimes(1);
		expect(invitationsService.checkCode).not.toHaveBeenCalled();
	});

	it('no permite al estudiante corregir un descargo existente sin código', async () => {
		observation.descargo = {
			id: 9,
			texto: 'Versión anterior',
			compromisos: null,
		} as any;
		await expect(
			service.saveDescargo(1, { texto: 'Nueva versión' }, estudiante),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(descargoRepo.save).not.toHaveBeenCalled();
	});

	it('permite al estudiante corregir con código válido y lo invalida', async () => {
		observation.descargo = {
			id: 9,
			texto: 'Versión anterior',
			compromisos: null,
		} as any;
		await service.saveDescargo(
			1,
			{ texto: 'Versión corregida', authCode: ' ABC123 ' },
			estudiante,
		);

		const descargoGuardado = descargoRepo.save.mock.calls[0][0];
		expect(descargoGuardado.texto).toBe('Versión corregida');
		expect(invitationsService.checkCode).toHaveBeenCalledWith(
			expect.objectContaining({
				code: 'ABC123',
				scope: 'observation_appeal',
			}),
			estudiante,
		);
		expect(invitationsService.consumeOrFail).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'ABC123', scope: 'observation_appeal' }),
			estudiante,
			expect.anything(),
		);
	});

	it('rechaza un código de autorización vencido', async () => {
		observation.descargo = {
			id: 9,
			texto: 'Versión anterior',
			compromisos: null,
		} as any;
		invitationsService.checkCode.mockResolvedValue({ valid: false });

		await expect(
			service.saveDescargo(
				1,
				{ texto: 'Nueva versión', authCode: 'ABC123' },
				estudiante,
			),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(descargoRepo.save).not.toHaveBeenCalled();
	});

	it('limita el listado del estudiante a sus propias observaciones', async () => {
		const andWhere = jest.fn().mockReturnThis();
		const qb = {
			leftJoinAndSelect: jest.fn().mockReturnThis(),
			andWhere,
			orderBy: jest.fn().mockReturnThis(),
			addOrderBy: jest.fn().mockReturnThis(),
			getMany: jest.fn().mockResolvedValue([observation]),
		};
		observationRepo.createQueryBuilder = jest.fn().mockReturnValue(qb);

		const result = await service.findAll({}, estudiante);

		expect(result).toHaveLength(1);
		expect(andWhere).toHaveBeenCalledWith('estudiante.id = :studentId', {
			studentId: 2,
		});
	});

	it('limita el listado de un usuario genérico a sus propias observaciones', async () => {
		const andWhere = jest.fn().mockReturnThis();
		const qb = {
			leftJoinAndSelect: jest.fn().mockReturnThis(),
			andWhere,
			orderBy: jest.fn().mockReturnThis(),
			addOrderBy: jest.fn().mockReturnThis(),
			getMany: jest.fn().mockResolvedValue([observation]),
		};
		observationRepo.createQueryBuilder = jest.fn().mockReturnValue(qb);

		const result = await service.findAll({}, usuarioEstudiante);

		expect(result).toHaveLength(1);
		expect(andWhere).toHaveBeenCalledWith('estudiante.id = :studentId', {
			studentId: 2,
		});
	});
});
