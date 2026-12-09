import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Role } from '../auth/roles.decorator';
import { Course } from '../courses/course.entity';
import { User } from '../users/user.entity';
import { EnrollmentStatus, UserToCourse } from '../users/userToCourse.entity';
import { ElectionsService } from './elections.service';
import { ElectionBallot } from './entities/election-ballot.entity';
import { ElectionCandidate } from './entities/election-candidate.entity';
import {
	Election,
	ElectionScope,
	ElectionStatus,
} from './entities/election.entity';
import { ElectionVoterRegistry } from './entities/election-voter-registry.entity';
import { GovernanceRoleCatalog } from './entities/governance-role-catalog.entity';
import { StudentGovernanceRole } from './entities/student-governance-role.entity';

const mockRepo = () => ({
	findOne: jest.fn(),
	find: jest.fn(),
	count: jest.fn(),
	update: jest.fn(),
	delete: jest.fn(),
	create: jest.fn((v) => v),
	save: jest.fn(async (v) => ({ id: 1, ...v })),
	createQueryBuilder: jest.fn(),
});

describe('ElectionsService', () => {
	let service: ElectionsService;
	let electionRepo: ReturnType<typeof mockRepo>;
	let candidateRepo: ReturnType<typeof mockRepo>;
	let voterRegistryRepo: ReturnType<typeof mockRepo>;
	let ballotRepo: ReturnType<typeof mockRepo>;
	let governanceRoleRepo: ReturnType<typeof mockRepo>;
	let userToCourseRepo: ReturnType<typeof mockRepo>;
	let userRepo: ReturnType<typeof mockRepo>;
	let catalogRepo: ReturnType<typeof mockRepo>;
	let mockManager: any;

	beforeEach(async () => {
		mockManager = {
			findOne: jest.fn(),
			create: jest.fn((_, v) => v),
			save: jest.fn(async (v) => v),
		};

		const module: TestingModule = await Test.createTestingModule({
			providers: [
				ElectionsService,
				{
					provide: DataSource,
					useValue: {
						transaction: jest.fn(async (cb) => cb(mockManager)),
					},
				},
				{
					provide: getRepositoryToken(GovernanceRoleCatalog),
					useValue: mockRepo(),
				},
				{ provide: getRepositoryToken(Election), useValue: mockRepo() },
				{
					provide: getRepositoryToken(ElectionCandidate),
					useValue: mockRepo(),
				},
				{
					provide: getRepositoryToken(ElectionVoterRegistry),
					useValue: mockRepo(),
				},
				{ provide: getRepositoryToken(ElectionBallot), useValue: mockRepo() },
				{
					provide: getRepositoryToken(StudentGovernanceRole),
					useValue: mockRepo(),
				},
				{ provide: getRepositoryToken(UserToCourse), useValue: mockRepo() },
				{ provide: getRepositoryToken(User), useValue: mockRepo() },
				{ provide: getRepositoryToken(Course), useValue: mockRepo() },
			],
		}).compile();

		service = module.get(ElectionsService);
		electionRepo = module.get(getRepositoryToken(Election));
		candidateRepo = module.get(getRepositoryToken(ElectionCandidate));
		voterRegistryRepo = module.get(getRepositoryToken(ElectionVoterRegistry));
		ballotRepo = module.get(getRepositoryToken(ElectionBallot));
		governanceRoleRepo = module.get(getRepositoryToken(StudentGovernanceRole));
		userToCourseRepo = module.get(getRepositoryToken(UserToCourse));
		userRepo = module.get(getRepositoryToken(User));
		catalogRepo = module.get(getRepositoryToken(GovernanceRoleCatalog));
	});

	it('rejects teacher creating an institute-wide election', async () => {
		const teacher = { id: 10, rol: Role.Teacher } as User;
		await expect(
			service.createElection(
				{
					title: 'Personero',
					year: 2026,
					scope: ElectionScope.INSTITUTE,
					instituteId: 1,
					isOfficialRole: true,
					roleCatalogId: 1,
				},
				teacher,
			),
		).rejects.toThrow(ForbiddenException);
	});

	it('enforces grade 11 eligibility for Consejo Directivo candidates', async () => {
		const admin = { id: 1, rol: Role.Admin } as User;
		electionRepo.findOne.mockResolvedValue({
			id: 5,
			status: ElectionStatus.DRAFT,
			year: 2026,
			isOfficialRole: true,
			institute: { id: 1 },
			roleCatalog: {
				code: 'CONSEJO_DIRECTIVO',
				requiresGradeCode: '11',
				requiresCouncilMember: false,
			},
			candidates: [],
		});
		userRepo.findOne.mockResolvedValue({ id: 20, name: 'Ana', lastName: 'Pérez' });
		userToCourseRepo.findOne.mockResolvedValue({
			user: { id: 20 },
			year: 2026,
			active: true,
			enrollmentStatus: EnrollmentStatus.MATRICULADO,
			course: {
				institute: { id: 1 },
				educationGradeLevel: { code: '10' },
			},
		});

		await expect(
			service.addCandidate(5, { studentId: 20 }, admin),
		).rejects.toThrow(BadRequestException);
	});

	it('prevents double virtual voting for the same student', async () => {
		const student = { id: 30, rol: Role.Student } as User;
		electionRepo.findOne.mockResolvedValue({
			id: 7,
			status: ElectionStatus.OPEN,
			year: 2026,
			scope: ElectionScope.INSTITUTE,
			allowBlankVote: true,
			institute: { id: 1 },
			candidates: [{ id: 100, active: true, isBlankVote: false }],
		});
		userToCourseRepo.find.mockResolvedValue([
			{
				course: { institute: { id: 1 } },
			},
		]);
		candidateRepo.findOne.mockResolvedValue({
			id: 100,
			active: true,
			isBlankVote: false,
		});
		mockManager.findOne.mockResolvedValue({ id: 999 });

		await expect(
			service.castVirtualVote(7, { candidateId: 100 }, student),
		).rejects.toThrow(ConflictException);
	});

	it('rejects voting when student belongs to a different course scope', async () => {
		const student = { id: 31, rol: Role.Student } as User;
		electionRepo.findOne.mockResolvedValue({
			id: 9,
			status: ElectionStatus.OPEN,
			year: 2026,
			scope: ElectionScope.COURSE,
			allowBlankVote: true,
			institute: { id: 1 },
			course: { id: 10 },
			candidates: [{ id: 101, active: true, isBlankVote: false }],
		});
		userToCourseRepo.find.mockResolvedValue([
			{
				course: { id: 20, institute: { id: 1 } },
			},
		]);

		await expect(
			service.castVirtualVote(9, { candidateId: 101 }, student),
		).rejects.toThrow(ForbiddenException);
	});

	it('assigns StudentGovernanceRole to the winning candidate on closeElection', async () => {
		const admin = { id: 1, rol: Role.Admin } as User;
		const election = {
			id: 8,
			title: 'Personero 2026',
			status: ElectionStatus.OPEN,
			year: 2026,
			isOfficialRole: true,
			institute: { id: 1 },
			createdBy: { id: 1 },
			roleCatalog: { id: 1, code: 'PERSONERO', name: 'Personero/a' },
			candidates: [
				{
					id: 11,
					ballotNumber: 1,
					displayName: 'Carlos',
					isBlankVote: false,
					student: { id: 55 },
				},
			],
		};
		electionRepo.findOne.mockResolvedValue(election);
		ballotRepo.find.mockResolvedValue([
			{ channel: 'VIRTUAL', isBlankVote: false, isNullVote: false, candidate: { id: 11 } },
			{ channel: 'OMR', isBlankVote: false, isNullVote: false, candidate: { id: 11 } },
		]);

		const res = await service.closeElection(8, admin);
		expect(res.results.totalBallots).toBe(2);
		expect(res.results.candidates[0].votes).toBe(2);
		expect(governanceRoleRepo.save).toHaveBeenCalled();
	});
});
