import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InvitationsService } from './invitations.service';
import { Invitation } from './invitation.entity';
import { FixedOrderGrant } from './fixed-order-grant.entity';
import { InvitationScope } from './invitation-scopes';
import { Role } from '../auth/roles.decorator';

describe('InvitationsService - plan 22', () => {
	let service: InvitationsService;
	let invitationRepo: any;
	let instituteRepo: any;
	let userRepo: any;
	let auditRepo: any;
	let grantRepo: any;
	let manager: any;
	let dataSource: any;

	const teacher = {
		id: 4,
		rol: Role.Teacher,
		institute: { id: 1 },
	} as any;
	const admin = { id: 1, rol: Role.Admin, institute: { id: 1 } } as any;
	const director = { id: 2, rol: Role.Director, institute: { id: 1 } } as any;

	const nuevaInvitacion = (overrides: Partial<Invitation> = {}): Invitation =>
		({
			id: 10,
			code: 'ABC123',
			scope: InvitationScope.EvidenceUpload,
			valid: true,
			exist: true,
			usedAt: null,
			expirationDate: new Date(Date.now() + 3600000).toISOString(),
			institute: { id: 1 },
			createdById: teacher.id,
			createdBy: teacher,
			targetId: '99',
			...overrides,
		}) as Invitation;

	beforeEach(() => {
		const rows = new Map<number, Invitation>();
		let nextId = 10;

		invitationRepo = {
			create: jest.fn((dto) => ({ ...dto, id: nextId++ })),
			save: jest.fn(async (invitation: Invitation) => {
				rows.set(invitation.id, invitation);
				return invitation;
			}),
			findOne: jest.fn(async ({ where }) => {
				const found = [...rows.values()].find((row) => {
					if (where.code !== undefined && row.code !== where.code) return false;
					if (where.scope !== undefined && row.scope !== where.scope) return false;
					return true;
				});
				return found ?? null;
			}),
			findOneOrFail: jest.fn(async ({ where }) => {
				const found = rows.get(where.id);
				if (!found) throw new Error('not found');
				return found;
			}),
			find: jest.fn(async () => [...rows.values()]),
			remove: jest.fn(async (invitation: Invitation) => {
				rows.delete(invitation.id);
			}),
			createQueryBuilder: jest.fn(),
		};
		invitationRepo.createQueryBuilder.mockReturnValue({
			leftJoinAndSelect: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			orderBy: jest.fn().mockReturnThis(),
			getMany: jest.fn().mockResolvedValue([]),
		});

		instituteRepo = {
			findOneOrFail: jest.fn(async () => ({ id: 1 })),
			findOne: jest.fn(async () => ({ id: 1 })),
		};
		userRepo = {
			find: jest.fn(async () => []),
			findOne: jest.fn(async () => director),
		};
		auditRepo = {
			create: jest.fn((dto) => dto),
			save: jest.fn(async (dto) => dto),
		};
		grantRepo = {
			create: jest.fn((dto) => dto),
			save: jest.fn(async (dto) => ({ ...dto, id: 1 })),
			findOne: jest.fn(async () => null),
		};

		manager = {
			getRepository: jest.fn((entity: unknown) => {
				if (entity === Invitation) return invitationRepo;
				if (entity === FixedOrderGrant) return grantRepo;
				return invitationRepo;
			}),
		};
		dataSource = {
			manager,
			transaction: jest.fn(async (callback: (em: any) => unknown) =>
				callback(manager),
			),
		};

		service = new InvitationsService(
			instituteRepo,
			invitationRepo,
			userRepo,
			auditRepo as any,
			grantRepo as any,
			dataSource,
		);
	});

	const guardar = (invitation: Invitation) => invitationRepo.save(invitation);

	it('rechaza un alcance fuera del catálogo', async () => {
		await expect(
			service.create(
				{
					expirationDate: new Date(Date.now() + 3600000).toISOString(),
					instituteId: 1,
					exist: true,
					valid: true,
					scope: 'comodin',
				} as any,
				admin,
			),
		).rejects.toBeInstanceOf(BadRequestException);
	});

	it('rechaza a un docente que intenta emitir un alcance de dirección', async () => {
		await expect(
			service.create(
				{
					expirationDate: new Date(Date.now() + 3600000).toISOString(),
					instituteId: 1,
					exist: true,
					valid: true,
					scope: InvitationScope.GradesReportUnlock,
				} as any,
				teacher,
			),
		).rejects.toBeInstanceOf(ForbiddenException);
	});

	it('permite al admin emitir los 8 alcances', async () => {
		for (const scope of Object.values(InvitationScope)) {
			const creada = await service.create(
				{
					expirationDate: new Date(Date.now() + 3600000).toISOString(),
					instituteId: 1,
					exist: true,
					valid: true,
					scope,
				} as any,
				admin,
			);
			expect(creada.scope).toBe(scope);
		}
	});

	it('asigna createdBy al usuario autenticado', async () => {
		const creada = await service.create(
			{
				expirationDate: new Date(Date.now() + 3600000).toISOString(),
				instituteId: 1,
				exist: true,
				valid: true,
				scope: InvitationScope.FixedOptionOrder,
				targetId: '77',
			} as any,
			teacher,
		);
		expect(creada.scope).toBe(InvitationScope.FixedOptionOrder);
		expect(creada.createdById).toBe(teacher.id);
		expect(creada.targetId).toBe('77');
	});

	it('consume el código una sola vez y registra usedAt', async () => {
		await guardar(nuevaInvitacion());
		const dto = {
			code: 'ABC123',
			scope: InvitationScope.EvidenceUpload,
			instituteId: 1,
		} as any;

		const resultado = await service.consumeCode(dto, teacher);
		expect(resultado.valid).toBe(true);
		expect(auditRepo.save).toHaveBeenCalledTimes(1);

		const segunda = await service.consumeCode(dto, teacher);
		expect(segunda.valid).toBe(false);
	});

	it('rechaza un código de otro alcance (sin comodín)', async () => {
		await guardar(nuevaInvitacion());
		const resultado = await service.consumeCode(
			{
				code: 'ABC123',
				scope: InvitationScope.EvidenceDelete,
			} as any,
			teacher,
		);
		expect(resultado.valid).toBe(false);
	});

	it('rechaza un código expirado', async () => {
		await guardar(
			nuevaInvitacion({
				expirationDate: new Date(Date.now() - 1000).toISOString(),
			}),
		);
		await expect(
			service.consumeOrFail(
				{ code: 'ABC123', scope: InvitationScope.EvidenceUpload } as any,
				teacher,
			),
		).rejects.toBeInstanceOf(BadRequestException);
	});

	it('emite un grant derivado para el orden fijo', async () => {
		await guardar(
			nuevaInvitacion({ scope: InvitationScope.FixedOptionOrder, targetId: '77' }),
		);
		const resultado = await service.consumeCode(
			{
				code: 'ABC123',
				scope: InvitationScope.FixedOptionOrder,
				targetId: '77',
			} as any,
			teacher,
		);
		expect((resultado as any).grantId).toBeDefined();
		expect(grantRepo.save).toHaveBeenCalledTimes(1);
	});

	it('devuelve 403 al no creador que intenta reactivar', async () => {
		await guardar(nuevaInvitacion());
		const otroProfesor = { id: 8, rol: Role.Teacher, institute: { id: 1 } } as any;
		await expect(service.reactivate(10, otroProfesor)).rejects.toBeInstanceOf(
			ForbiddenException,
		);
	});

	it('el admin puede reactivar y limpia usedAt con vigencia del alcance', async () => {
		await guardar(
			nuevaInvitacion({
				valid: false,
				usedAt: new Date(),
				scope: InvitationScope.GradesReportUnlock,
			}),
		);
		const reactivada = await service.reactivate(10, admin);
		expect(reactivada.valid).toBe(true);
		expect(reactivada.usedAt).toBeNull();
		const horas =
			(new Date(reactivada.expirationDate).getTime() - Date.now()) / 3600000;
		expect(horas).toBeGreaterThan(1);
		expect(horas).toBeLessThanOrEqual(2);
	});

	it('un docente solo ve sus propios códigos', async () => {
		await guardar(nuevaInvitacion({ createdById: teacher.id }));
		await guardar(
			nuevaInvitacion({
				id: 11,
				code: 'XYZ999',
				createdById: 999,
			}),
		);
		const qb = {
			leftJoinAndSelect: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			orderBy: jest.fn().mockReturnThis(),
			getMany: jest.fn(async () => [...invitationRepo.findOne.mock.results]),
		};
		qb.getMany.mockImplementation(async () => {
			const owner = 4;
			return [...(await invitationRepo.find())].filter(
				(row: Invitation) => row.createdById === owner,
			);
		});
		invitationRepo.createQueryBuilder.mockReturnValue(qb);

		const resultado = await service.findAll({} as any, teacher);
		expect(resultado).toHaveLength(1);
		expect(qb.andWhere).toHaveBeenCalledWith(
			'invitation.createdById = :ownerId',
			{ ownerId: teacher.id },
		);
	});

	it('el admin no puede consultar códigos de otro admin', async () => {
		userRepo.findOne.mockResolvedValue({ id: 3, rol: Role.Admin });
		await expect(
			service.findAll({ userId: 3 } as any, admin),
		).rejects.toBeInstanceOf(ForbiddenException);
	});
});
