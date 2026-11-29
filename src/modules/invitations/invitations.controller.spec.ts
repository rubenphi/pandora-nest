import { Test, TestingModule } from '@nestjs/testing';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

describe('InvitationsController', () => {
	let controller: InvitationsController;
	const invitationsService = {
		create: jest.fn(),
		findAll: jest.fn(),
		findOne: jest.fn(),
		update: jest.fn(),
		reactivate: jest.fn(),
		remove: jest.fn(),
		checkCode: jest.fn(),
		consumeCode: jest.fn(),
		validateFixedOrder: jest.fn(),
		getAssignableUsers: jest.fn(),
		findAudit: jest.fn(),
	};

	beforeEach(async () => {
		const module: TestingModule = await Test.createTestingModule({
			controllers: [InvitationsController],
			providers: [{ provide: InvitationsService, useValue: invitationsService }],
		}).compile();

		controller = module.get<InvitationsController>(InvitationsController);
	});

	it('should be defined', () => {
		expect(controller).toBeDefined();
	});

	it('expone el consumo, la comprobación y la reactivación', () => {
		expect(typeof controller.consume).toBe('function');
		expect(typeof controller.check).toBe('function');
		expect(typeof controller.reactivate).toBe('function');
	});
});
