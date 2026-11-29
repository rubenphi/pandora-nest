import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ActivityEvidencesService } from './activity-evidences.service';
import { ActivityEvidence } from './activity-evidence.entity';
import { Activity } from '../activities/activity.entity';
import { Grade } from '../grades/grade.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';
import { Invitation } from '../invitations/invitation.entity';
import { User } from '../users/user.entity';
import { Group } from '../groups/group.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { Role } from '../auth/roles.decorator';
import { InvitationsService } from '../invitations/invitations.service';
import { BadRequestException } from '@nestjs/common';

describe('ActivityEvidencesService - Permissions & Validation', () => {
	let service: ActivityEvidencesService;
	let evidenceRepo: any;
	let activityRepo: any;
	let gradeRepo: any;
	let scoreRepo: any;
	let invitationRepo: any;
	let userRepo: any;
	let groupRepo: any;
	let userToGroupRepo: any;
	let invitationsService: any;

	beforeEach(async () => {
		evidenceRepo = {
			create: jest.fn().mockImplementation((dto) => dto),
			save: jest.fn().mockImplementation(async (entity) => ({ id: 1, ...entity })),
			findOne: jest.fn(),
			find: jest.fn().mockResolvedValue([]),
			count: jest.fn().mockResolvedValue(0),
			remove: jest.fn().mockResolvedValue(true),
		};

		activityRepo = {
			findOne: jest.fn(),
		};

		gradeRepo = {
			find: jest.fn().mockResolvedValue([]),
		};

		scoreRepo = {
			count: jest.fn().mockResolvedValue(0),
		};

		invitationRepo = {
			findOne: jest.fn(),
		};

		userRepo = {
			findOne: jest.fn(),
		};

		groupRepo = {
			findOne: jest.fn(),
		};

		userToGroupRepo = {
			find: jest.fn().mockResolvedValue([]),
		};

		invitationsService = {
			checkCode: jest.fn().mockResolvedValue({ valid: true }),
			consumeOrFail: jest.fn().mockResolvedValue(undefined),
		};

		const module: TestingModule = await Test.createTestingModule({
			providers: [
				ActivityEvidencesService,
				{ provide: getRepositoryToken(ActivityEvidence), useValue: evidenceRepo },
				{ provide: getRepositoryToken(Activity), useValue: activityRepo },
				{ provide: getRepositoryToken(Grade), useValue: gradeRepo },
				{ provide: getRepositoryToken(StudentCriterionScore), useValue: scoreRepo },
				{ provide: getRepositoryToken(Invitation), useValue: invitationRepo },
				{ provide: getRepositoryToken(User), useValue: userRepo },
				{ provide: getRepositoryToken(Group), useValue: groupRepo },
				{ provide: getRepositoryToken(UserToGroup), useValue: userToGroupRepo },
				{ provide: InvitationsService, useValue: invitationsService },
			],
		}).compile();

		service = module.get<ActivityEvidencesService>(ActivityEvidencesService);
	});

	it('should be defined', () => {
		expect(service).toBeDefined();
	});

	it('should block student upload if activity is manually closed', async () => {
		const studentUser: any = { id: 10, rol: Role.Student };
		activityRepo.findOne.mockResolvedValue({
			id: 1,
			isClosed: true,
			activityType: 'individual',
		});

		const dummyFile: any = {
			originalname: 'tarea.pdf',
			buffer: Buffer.from('mock pdf content'),
		};

		await expect(
			service.processAndSaveEvidenceForStudents(
				[dummyFile],
				[10],
				1,
				1,
				studentUser,
			),
		).rejects.toThrow(BadRequestException);
	});

	it('should ALLOW teacher upload even if activity is manually closed', async () => {
		const teacherUser: any = { id: 2, rol: Role.Teacher };
		activityRepo.findOne.mockResolvedValue({
			id: 1,
			isClosed: true,
			activityType: 'individual',
		});

		const dummyFile: any = {
			originalname: 'tarea.pdf',
			buffer: Buffer.from('%PDF-1.4 dummy content'),
		};

		const result = await service.processAndSaveEvidenceForStudents(
			[dummyFile],
			[10],
			1,
			1,
			teacherUser,
		);

		expect(result).toBeDefined();
		expect(result.length).toBe(1);
	});

	it('should block student upload if already graded and no authCode provided', async () => {
		const studentUser: any = { id: 10, rol: Role.Student };
		activityRepo.findOne.mockResolvedValue({
			id: 1,
			isClosed: false,
			activityType: 'individual',
		});

		// Student has a grade
		gradeRepo.find.mockResolvedValue([{ id: 100, grade: 4.5 }]);

		const dummyFile: any = {
			originalname: 'tarea.pdf',
			buffer: Buffer.from('%PDF-1.4 dummy content'),
		};

		await expect(
			service.processAndSaveEvidenceForStudents(
				[dummyFile],
				[10],
				1,
				1,
				studentUser,
			),
		).rejects.toThrow('Esta actividad ya cuenta con calificación registrada');
	});

	it('should ALLOW student upload if already graded when valid authCode is provided', async () => {
		const studentUser: any = { id: 10, rol: Role.Student };
		activityRepo.findOne.mockResolvedValue({
			id: 1,
			isClosed: false,
			activityType: 'individual',
		});

		gradeRepo.find.mockResolvedValue([{ id: 100, grade: 4.5 }]);
		invitationsService.checkCode.mockResolvedValue({ valid: true });

		const dummyFile: any = {
			originalname: 'tarea.pdf',
			buffer: Buffer.from('%PDF-1.4 dummy content'),
		};

		const result = await service.processAndSaveEvidenceForStudents(
			[dummyFile],
			[10],
			1,
			1,
			studentUser,
			'AUTH123',
		);

		expect(result).toBeDefined();
		expect(result.length).toBe(1);
		expect(invitationsService.checkCode).toHaveBeenCalledWith(
			expect.objectContaining({
				code: 'AUTH123',
				scope: 'evidence_upload',
			}),
			studentUser,
		);
		expect(invitationsService.consumeOrFail).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'AUTH123', scope: 'evidence_upload' }),
			studentUser,
		);
	});

	it('should link evidence to all group members when activity is group and student belongs to course group', async () => {
		const studentUser: any = { id: 10, rol: Role.Student };
		activityRepo.findOne.mockResolvedValue({
			id: 1,
			isClosed: false,
			activityType: 'group',
			lesson: { course: { id: 5 } },
		});

		// Student belongs to a group with members 10, 11, 12
		userToGroupRepo.find.mockResolvedValue([
			{
				active: true,
				group: {
					id: 99,
					name: 'Equipo Alfa',
					active: true,
					course: { id: 5 },
					usersToGroup: [
						{ active: true, user: { id: 10 } },
						{ active: true, user: { id: 11 } },
						{ active: true, user: { id: 12 } },
					],
				},
			},
		]);

		const dummyFile: any = {
			originalname: 'trabajo_grupal.pdf',
			buffer: Buffer.from('%PDF-1.4 dummy content'),
		};

		const result = await service.processAndSaveEvidenceForStudents(
			[dummyFile],
			[10],
			1,
			1,
			studentUser,
		);

		expect(result).toBeDefined();
		// Evidence saved for all 3 group members
		expect(result.length).toBe(3);
	});
});
