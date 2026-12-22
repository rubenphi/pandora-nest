import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { UserGuardian } from './user-guardian.entity';
import { Institute } from '../institutes/institute.entity';
import { Invitation } from '../invitations/invitation.entity';
import { UserToCourse } from './userToCourse.entity';
import { UserToGroup } from './userToGroup.entity';
import { Course } from '../courses/course.entity';
import { Group } from '../groups/group.entity';
import { InvitationsService } from '../invitations/invitations.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { Role } from '../auth/roles.decorator';

describe('UsersService', () => {
	let service: UsersService;
	let userRepo: any;

	const createRepoMock = () => ({
		find: jest.fn().mockResolvedValue([]),
		findOne: jest.fn().mockResolvedValue(null),
		findOneBy: jest.fn().mockResolvedValue(null),
		create: jest.fn((dto) => dto),
		save: jest.fn(async (entity) => entity),
		preload: jest.fn(async (dto) => ({ ...dto })),
		update: jest.fn().mockResolvedValue({ affected: 1 }),
		manager: {
			transaction: jest.fn(async (cb: any) =>
				cb({
					getRepository: () => ({
						findOne: jest.fn().mockResolvedValue(null),
						save: jest.fn(async (entity) => entity),
					}),
				}),
			),
		},
	});

	beforeEach(async () => {
		userRepo = createRepoMock();
		const module: TestingModule = await Test.createTestingModule({
			providers: [
				UsersService,
				{ provide: getRepositoryToken(User), useValue: userRepo },
				{ provide: getRepositoryToken(UserGuardian), useValue: createRepoMock() },
				{ provide: getRepositoryToken(Institute), useValue: createRepoMock() },
				{ provide: getRepositoryToken(Invitation), useValue: createRepoMock() },
				{ provide: getRepositoryToken(UserToCourse), useValue: createRepoMock() },
				{ provide: getRepositoryToken(UserToGroup), useValue: createRepoMock() },
				{ provide: getRepositoryToken(Course), useValue: createRepoMock() },
				{ provide: getRepositoryToken(Group), useValue: createRepoMock() },
				{
					provide: InvitationsService,
					useValue: {
						checkCode: jest.fn().mockResolvedValue({ valid: true }),
						consumeOrFail: jest.fn().mockResolvedValue(undefined),
					},
				},
				{
					provide: SubscriptionsService,
					useValue: {
						enforceTeacherLimit: jest.fn().mockResolvedValue(undefined),
					},
				},
			],
		}).compile();

		service = module.get<UsersService>(UsersService);
	});

	it('should be defined', () => {
		expect(service).toBeDefined();
	});

	describe('updateOwnProfile', () => {
		it('allows a teacher to update personal fields', async () => {
			userRepo.findOne
				.mockResolvedValueOnce({
					id: 10,
					name: 'Ana',
					lastName: 'Pérez',
					email: 'ana@escuela.edu',
					telephone: '3001112233',
					rol: Role.Teacher,
				})
				.mockResolvedValueOnce(null); // sameEmail check

			const result = await service.updateOwnProfile(
				10,
				{ name: 'Ana María', telephone: '3009998877' },
				{ id: 10, rol: Role.Teacher } as User,
			);

			expect(result.name).toBe('Ana María');
			expect(result.telephone).toBe('3009998877');
		});

		it('blocks a student from changing name or email', async () => {
			userRepo.findOne.mockResolvedValueOnce({
				id: 20,
				name: 'Luis',
				lastName: 'Gómez',
				email: 'luis@escuela.edu',
				telephone: '3000000000',
				rol: Role.Student,
			});

			await expect(
				service.updateOwnProfile(
					20,
					{ name: 'Luis Nuevo' },
					{ id: 20, rol: Role.Student } as User,
				),
			).rejects.toThrow(ForbiddenException);
		});

		it('allows a student to update only password', async () => {
			userRepo.findOne.mockResolvedValueOnce({
				id: 20,
				name: 'Luis',
				lastName: 'Gómez',
				email: 'luis@escuela.edu',
				rol: Role.Student,
			});

			const result = await service.updateOwnProfile(
				20,
				{ password: 'nuevaPassword123' },
				{ id: 20, rol: Role.Student } as User,
			);

			expect(userRepo.save).toHaveBeenCalled();
			expect((result as any).password).toBeUndefined();
		});
	});

	describe('updateUser (admin & hierarchy rules)', () => {
		it('prevents an admin from promoting themselves to superadmin', async () => {
			userRepo.findOne.mockResolvedValueOnce({
				id: 1,
				rol: Role.Admin,
				institute: { id: 5 },
			});

			await expect(
				service.updateUser(
					1,
					{ rol: Role.SuperAdmin } as any,
					{ id: 1, rol: Role.Admin, institute: { id: 5 } } as User,
				),
			).rejects.toThrow(ForbiddenException);
		});

		it('prevents a director from changing identity documents', async () => {
			userRepo.findOne.mockResolvedValueOnce({
				id: 30,
				rol: Role.Student,
				document: '12345',
				documentType: '2',
				code: 12345,
				institute: { id: 5 },
			});

			await expect(
				service.updateUser(
					30,
					{ document: '99999' } as any,
					{ id: 2, rol: Role.Director, institute: { id: 5 } } as User,
				),
			).rejects.toThrow(ForbiddenException);
		});

		it('allows school admin to change identity document of a user in their institute', async () => {
			userRepo.findOne
				.mockResolvedValueOnce({
					id: 30,
					rol: Role.Student,
					document: '12345',
					documentType: '2',
					code: 12345,
					institute: { id: 5 },
				})
				.mockResolvedValueOnce(null); // sameEmail/sameCode

			userRepo.preload.mockResolvedValueOnce({
				id: 30,
				rol: Role.Student,
				document: '99999',
				documentType: '0',
				markerCode: 1,
			});

			const result = await service.updateUser(
				30,
				{ document: '99999', documentType: '0' } as any,
				{ id: 1, rol: Role.Admin, institute: { id: 5 } } as User,
			);

			expect(result.document).toBe('99999');
		});

		it('prevents an admin from editing a user in another institute', async () => {
			userRepo.findOne.mockResolvedValueOnce({
				id: 30,
				rol: Role.Student,
				institute: { id: 99 },
			});

			await expect(
				service.updateUser(
					30,
					{ name: 'Otro' } as any,
					{ id: 1, rol: Role.Admin, institute: { id: 5 } } as User,
				),
			).rejects.toThrow(ForbiddenException);
		});
	});

	describe('getUserByCode', () => {
		const mockQueryBuilder = () => {
			const qb: any = {
				leftJoinAndSelect: jest.fn().mockReturnThis(),
				addSelect: jest.fn().mockReturnThis(),
				where: jest.fn().mockReturnThis(),
				orderBy: jest.fn().mockReturnThis(),
				addOrderBy: jest.fn().mockReturnThis(),
				getOne: jest.fn().mockResolvedValue(null),
				getMany: jest.fn().mockResolvedValue([]),
			};
			userRepo.createQueryBuilder = jest.fn().mockReturnValue(qb);
			return qb;
		};

		it('queries only email and document when identifier is non-numeric (avoids integer cast error on Postgres)', async () => {
			const qb = mockQueryBuilder();
			await service.getUserByCode('  docente@colegio.edu  ');

			expect(qb.where).toHaveBeenCalledWith(
				'(LOWER(user.email) = LOWER(:identifier) OR LOWER(user.document) = LOWER(:identifier))',
				{ identifier: 'docente@colegio.edu' },
			);
		});

		it('queries numeric code, email, and document when identifier is a valid 32-bit integer', async () => {
			const qb = mockQueryBuilder();
			await service.getUserByCode('10987654');

			expect(qb.where).toHaveBeenCalledWith(
				'(user.code = :numericCode OR LOWER(user.email) = LOWER(:identifier) OR LOWER(user.document) = LOWER(:identifier))',
				{ numericCode: 10987654, identifier: '10987654' },
			);
		});

		it('returns null without querying when identifier is blank', async () => {
			const qb = mockQueryBuilder();
			const res = await service.getUserByCode('   ');

			expect(res).toBeNull();
			expect(qb.getOne).not.toHaveBeenCalled();
		});
	});
});
