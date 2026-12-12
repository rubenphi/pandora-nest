import { ForbiddenException } from '@nestjs/common';
import { SyncService } from './sync.service';

describe('SyncService — Resolución por UUID, aprovisionamiento (1A) y verificación LAN->Nube (2B)', () => {
	function createHarness(options: {
		existingInstitute?: any;
		existingUser?: any;
		instUserCount?: number;
		provisionedId?: number;
	}) {
		const savedInstitutes: any[] = [];
		const instRepo: any = {
			createQueryBuilder: jest.fn().mockReturnValue({
				withDeleted: jest.fn().mockReturnThis(),
				where: jest.fn().mockReturnThis(),
				getOne: jest.fn().mockResolvedValue(options.existingInstitute ?? null),
			}),
			create: jest.fn().mockImplementation((d: any) => ({ ...(d || {}) })),
			save: jest.fn().mockImplementation(async (entity: any) => {
				const saved = { ...entity, id: options.provisionedId ?? 48 };
				savedInstitutes.push(saved);
				return saved;
			}),
		};

		const userRepo: any = {
			createQueryBuilder: jest.fn().mockReturnValue({
				withDeleted: jest.fn().mockReturnThis(),
				leftJoinAndSelect: jest.fn().mockReturnThis(),
				innerJoin: jest.fn().mockReturnThis(),
				where: jest.fn().mockReturnThis(),
				getOne: jest.fn().mockResolvedValue(options.existingUser ?? null),
				getCount: jest.fn().mockResolvedValue(options.instUserCount ?? 1),
			}),
		};

		const dataSource: any = {
			options: { type: 'postgres' },
			entityMetadatas: [
				{
					name: 'Institute',
					target: 'Institute',
					columns: [
						{ propertyName: 'id', isPrimary: true },
						{ propertyName: 'name', isPrimary: false },
						{ propertyName: 'syncUuid', isPrimary: false },
						{ propertyName: 'exist', isPrimary: false },
					],
					relations: [],
				},
			],
			getRepository: jest.fn().mockImplementation((name: string) => {
				if (name === 'Institute') return instRepo;
				if (name === 'User') return userRepo;
				return {};
			}),
		};

		const service = new SyncService(
			dataSource,
			{} as any,
			{} as any,
			{} as any,
			{ getNodeRole: () => 'client' } as any,
			{} as any,
		);

		return { service, savedInstitutes };
	}

	it('Caso 1 (Decisión 1A): provisiona una institución nueva en la nube usando syncUuid sin colisionar con id=1', async () => {
		const { service, savedInstitutes } = createHarness({
			existingInstitute: null,
			provisionedId: 48,
		});

		const instUuid = 'inst-uuid-nuevo-001';
		const directorUuid = 'user-uuid-director-001';

		const resolvedId = await service.resolveSyncInstituteId(
			{
				id: 0,
				rol: 'sync_client',
				institute: { id: 1 },
				_syncInstituteUuid: instUuid,
				_syncUserUuid: directorUuid,
				_syncTarget: 'cloud',
			},
			{
				allowProvisionFromBatch: {
					deviceId: 'dev-1',
					items: [
						{
							entityName: 'Institute',
							syncUuid: instUuid,
							data: { name: 'Colegio Nuevo Offline', exist: true },
							fkRefs: {
								owner: { targetEntity: 'User', syncUuid: directorUuid },
							},
						},
						{
							entityName: 'User',
							syncUuid: directorUuid,
							data: { rol: 'director', code: 'DIR01' },
						},
					],
				},
				requireExisting: true,
				checkCloudUser: true,
			},
		);

		expect(resolvedId).toBe(48);
		expect(savedInstitutes).toHaveLength(1);
		expect(savedInstitutes[0].syncUuid).toBe(instUuid);
		expect(savedInstitutes[0].name).toBe('Colegio Nuevo Offline');
	});

	it('Caso 2 (Decisión 2B): rechaza con CLOUD_USER_NOT_SYNCED si el usuario LAN aún no existe en la nube', async () => {
		const { service } = createHarness({
			existingInstitute: { id: 47, syncUuid: 'inst-uuid-lan-47' },
			existingUser: null,
			instUserCount: 5,
		});

		await expect(
			service.resolveSyncInstituteId(
				{
					id: 0,
					rol: 'sync_client',
					institute: { id: 1 },
					_syncInstituteUuid: 'inst-uuid-lan-47',
					_syncUserUuid: 'user-uuid-lan-estudiante',
					_syncTarget: 'cloud',
				},
				{
					requireExisting: true,
					checkCloudUser: true,
				},
			),
		).rejects.toThrow(ForbiddenException);
	});

	it('Caso 2 (Decisión 2B): también rechaza si ni la institución ni el estudiante han sido subidos por el servidor LAN', async () => {
		const { service, savedInstitutes } = createHarness({
			existingInstitute: null,
		});

		const instUuid = 'inst-uuid-lan-no-subida';
		const studentUuid = 'user-uuid-lan-estudiante';

		await expect(
			service.resolveSyncInstituteId(
				{
					id: 0,
					rol: 'sync_client',
					institute: { id: 1 },
					_syncInstituteUuid: instUuid,
					_syncUserUuid: studentUuid,
					_syncTarget: 'cloud',
				},
				{
					allowProvisionFromBatch: {
						deviceId: 'dev-student',
						items: [
							{
								entityName: 'Institute',
								syncUuid: instUuid,
								data: { name: 'Colegio LAN', exist: true },
								fkRefs: {
									owner: { targetEntity: 'User', syncUuid: 'otro-director-uuid' },
								},
							},
							{
								entityName: 'User',
								syncUuid: studentUuid,
								data: { rol: 'user', code: 'EST01' },
							},
						],
					},
					requireExisting: true,
					checkCloudUser: true,
				},
			),
		).rejects.toThrow(ForbiddenException);

		expect(savedInstitutes).toHaveLength(0);
	});
});
