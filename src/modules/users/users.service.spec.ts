import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { Institute } from '../institutes/institute.entity';
import { Invitation } from '../invitations/invitation.entity';
import { UserToCourse } from './userToCourse.entity';
import { UserToGroup } from './userToGroup.entity';
import { Course } from '../courses/course.entity';
import { InvitationsService } from '../invitations/invitations.service';

describe('UsersService', () => {
	let service: UsersService;
	const repository = () => ({
		find: jest.fn().mockResolvedValue([]),
		findOne: jest.fn().mockResolvedValue(null),
		findOneBy: jest.fn().mockResolvedValue(null),
		create: jest.fn((dto) => dto),
		save: jest.fn(async (entity) => entity),
		preload: jest.fn(async (dto) => ({ ...dto })),
		update: jest.fn().mockResolvedValue({ affected: 1 }),
		manager: { transaction: jest.fn(async (cb: any) => cb({})) },
	});

	beforeEach(async () => {
		const module: TestingModule = await Test.createTestingModule({
			providers: [
				UsersService,
				{ provide: getRepositoryToken(User), useValue: repository() },
				{ provide: getRepositoryToken(Institute), useValue: repository() },
				{ provide: getRepositoryToken(Invitation), useValue: repository() },
				{ provide: getRepositoryToken(UserToCourse), useValue: repository() },
				{ provide: getRepositoryToken(UserToGroup), useValue: repository() },
				{ provide: getRepositoryToken(Course), useValue: repository() },
				{
					provide: InvitationsService,
					useValue: {
						checkCode: jest.fn().mockResolvedValue({ valid: true }),
						consumeOrFail: jest.fn().mockResolvedValue(undefined),
					},
				},
			],
		}).compile();

		service = module.get<UsersService>(UsersService);
	});

	it('should be defined', () => {
		expect(service).toBeDefined();
	});
});
