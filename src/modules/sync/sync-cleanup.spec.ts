import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Role } from '../auth/roles.decorator';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

describe('Plan 32 — Limpieza de archivos por año y huérfanos', () => {
	function createSyncServiceHarness(options: {
		objects: Array<{ relativePath: string; filename: string; size: number }>;
		instituteRows?: Array<Record<string, any>>;
		activity2024Rows?: Array<Record<string, any>>;
		activityOtherRows?: Array<Record<string, any>>;
	}) {
		const deletedPaths: string[] = [];
		const deletedManifests: any[] = [];
		const outboxWrites: any[] = [];

		const cloudStorage = {
			isGcsEnabled: jest.fn().mockReturnValue(false),
			listObjects: jest.fn().mockResolvedValue(options.objects),
			deleteObject: jest.fn().mockImplementation(async (relPath: string) => {
				deletedPaths.push(relPath);
			}),
		};

		const makeQb = (metaName: string, callIndexRef: { count: number }) => {
			const qb: any = {
				select: jest.fn().mockReturnThis(),
				andWhere: jest.fn().mockReturnThis(),
				innerJoin: jest.fn().mockReturnThis(),
				getMany: jest.fn().mockImplementation(async () => {
					if (metaName === 'Institute') {
						return options.instituteRows || [];
					}
					if (metaName === 'Activity') {
						const idx = callIndexRef.count++;
						if (idx === 0) return options.activity2024Rows || [];
						return options.activityOtherRows || [];
					}
					return [];
				}),
			};
			return qb;
		};

		const activityCallRef = { count: 0 };

		const entityMetadatas: any[] = [
			{
				name: 'Institute',
				tableName: 'institutes',
				target: 'Institute',
				columns: [
					{ propertyName: 'id', databaseName: 'id', type: 'int' },
					{ propertyName: 'logoUrl', databaseName: 'logoUrl', type: 'varchar' },
				],
				relations: [],
			},
			{
				name: 'Activity',
				tableName: 'activities',
				target: 'Activity',
				columns: [
					{ propertyName: 'id', databaseName: 'id', type: 'int' },
					{ propertyName: 'pdfUrl', databaseName: 'pdfUrl', type: 'varchar' },
					{ propertyName: 'year', databaseName: 'year', type: 'int' },
					{
						propertyName: 'deletedAt',
						databaseName: 'deletedAt',
						type: 'datetime',
					},
					{
						propertyName: 'instituteId',
						databaseName: 'instituteId',
						type: 'int',
					},
				],
				relations: [],
			},
		];

		const dataSource: any = {
			entityMetadatas,
			getRepository: jest.fn().mockImplementation((target: string) => ({
				createQueryBuilder: jest.fn().mockImplementation(() => {
					if (target === 'Institute') {
						return makeQb('Institute', { count: 0 });
					}
					return makeQb('Activity', activityCallRef);
				}),
			})),
			query: jest.fn().mockResolvedValue([]),
		};

		const outboxRepo: any = {
			save: jest.fn().mockImplementation(async (x: any) => {
				outboxWrites.push(x);
				return x;
			}),
			insert: jest.fn().mockImplementation(async (x: any) => {
				outboxWrites.push(x);
				return x;
			}),
		};

		const syncStateRepo: any = {};
		const fileManifestRepo: any = {
			delete: jest.fn().mockImplementation(async (criteria: any) => {
				deletedManifests.push(criteria);
			}),
		};
		const networkDiscovery: any = {};

		const service = new SyncService(
			dataSource,
			outboxRepo,
			syncStateRepo,
			fileManifestRepo,
			networkDiscovery,
			cloudStorage as any,
		);

		return {
			service,
			deletedPaths,
			deletedManifests,
			outboxWrites,
			cloudStorage,
		};
	}

	it('protege archivos de branding/institución y archivos compartidos con otros años, y no toca sync_outbox', async () => {
		const harness = createSyncServiceHarness({
			objects: [
				{
					relativePath: 'inst_1/only-2024.pdf',
					filename: 'only-2024.pdf',
					size: 1024 * 1024,
				},
				{
					relativePath: 'inst_1/shared-2024-2026.pdf',
					filename: 'shared-2024-2026.pdf',
					size: 2 * 1024 * 1024,
				},
				{
					relativePath: 'inst_1/logo-colegio.png',
					filename: 'logo-colegio.png',
					size: 512 * 1024,
				},
			],
			instituteRows: [{ logoUrl: '/files/uploads/inst_1/logo-colegio.png' }],
			activity2024Rows: [
				{ pdfUrl: '/files/uploads/inst_1/only-2024.pdf' },
				{ pdfUrl: '/files/uploads/inst_1/shared-2024-2026.pdf' },
			],
			activityOtherRows: [
				{ pdfUrl: '/files/uploads/inst_1/shared-2024-2026.pdf' },
			],
		});

		const preview = await harness.service.cleanupFilesByYear({
			year: 2024,
			dryRun: true,
			instituteId: 1,
		});

		expect(preview.fileCount).toBe(1);
		expect(preview.totalMB).toBe(1);
		expect(preview.deletedCount).toBe(0);
		expect(harness.deletedPaths).toEqual([]);

		// Reiniciar conteo de Activity para la ejecución real
		const execHarness = createSyncServiceHarness({
			objects: [
				{
					relativePath: 'inst_1/only-2024.pdf',
					filename: 'only-2024.pdf',
					size: 1024 * 1024,
				},
				{
					relativePath: 'inst_1/shared-2024-2026.pdf',
					filename: 'shared-2024-2026.pdf',
					size: 2 * 1024 * 1024,
				},
				{
					relativePath: 'inst_1/logo-colegio.png',
					filename: 'logo-colegio.png',
					size: 512 * 1024,
				},
			],
			instituteRows: [{ logoUrl: '/files/uploads/inst_1/logo-colegio.png' }],
			activity2024Rows: [
				{ pdfUrl: '/files/uploads/inst_1/only-2024.pdf' },
				{ pdfUrl: '/files/uploads/inst_1/shared-2024-2026.pdf' },
			],
			activityOtherRows: [
				{ pdfUrl: '/files/uploads/inst_1/shared-2024-2026.pdf' },
			],
		});

		const result = await execHarness.service.cleanupFilesByYear({
			year: 2024,
			dryRun: false,
			instituteId: 1,
		});

		expect(result.deletedCount).toBe(1);
		expect(result.freedMB).toBe(1);
		expect(execHarness.deletedPaths).toEqual(['inst_1/only-2024.pdf']);
		expect(execHarness.deletedManifests).toEqual([
			{ relativePath: 'inst_1/only-2024.pdf' },
		]);
		expect(execHarness.outboxWrites).toEqual([]);
	});

	it('rechaza en RolesGuard a docente/estudiante en endpoints de nube y permite admin/superadmin', () => {
		const reflector = new Reflector();
		const guard = new RolesGuard(reflector);

		const makeCtx = (handler: any, rol: string) =>
			({
				getHandler: () => handler,
				switchToHttp: () => ({
					getRequest: () => ({ user: { id: 1, rol } }),
				}),
			}) as any;

		const cloudYearHandler = SyncController.prototype.cleanupCloudFilesByYear;
		const cloudOrphansHandler = SyncController.prototype.cleanupCloudOrphans;

		expect(guard.canActivate(makeCtx(cloudYearHandler, Role.Teacher))).toBe(
			false,
		);
		expect(guard.canActivate(makeCtx(cloudYearHandler, Role.Student))).toBe(
			false,
		);
		expect(guard.canActivate(makeCtx(cloudYearHandler, Role.Admin))).toBe(true);
		expect(guard.canActivate(makeCtx(cloudYearHandler, Role.SuperAdmin))).toBe(
			true,
		);

		expect(guard.canActivate(makeCtx(cloudOrphansHandler, Role.Teacher))).toBe(
			false,
		);
		expect(guard.canActivate(makeCtx(cloudOrphansHandler, Role.Admin))).toBe(
			true,
		);
	});

	it('Plan 33: protege carpetas transversales (branding, omr_templates, users, materials, questions) y otros años en cleanupFilesByYear', async () => {
		const harness = createSyncServiceHarness({
			objects: [
				{
					relativePath: 'inst_1/2024/evidences/ev-2024.pdf',
					filename: 'ev-2024.pdf',
					size: 1024 * 1024,
				},
				{
					relativePath: 'inst_1/2026/evidences/ev-2026.pdf',
					filename: 'ev-2026.pdf',
					size: 1024 * 1024,
				},
				{
					relativePath: 'inst_1/branding/logo.png',
					filename: 'logo.png',
					size: 512 * 1024,
				},
				{
					relativePath: 'inst_1/omr_templates/tpl.jpg',
					filename: 'tpl.jpg',
					size: 512 * 1024,
				},
				{
					relativePath: 'inst_1/users/avatar.jpg',
					filename: 'avatar.jpg',
					size: 256 * 1024,
				},
				{
					relativePath: 'inst_1/materials/guia.pdf',
					filename: 'guia.pdf',
					size: 512 * 1024,
				},
				{
					relativePath: 'inst_1/questions/q1.png',
					filename: 'q1.png',
					size: 256 * 1024,
				},
			],
			activity2024Rows: [
				{ pdfUrl: '/files/uploads/inst_1/2024/evidences/ev-2024.pdf' },
				{ pdfUrl: '/files/uploads/inst_1/2026/evidences/ev-2026.pdf' },
				{ pdfUrl: '/files/uploads/inst_1/branding/logo.png' },
				{ pdfUrl: '/files/uploads/inst_1/omr_templates/tpl.jpg' },
				{ pdfUrl: '/files/uploads/inst_1/users/avatar.jpg' },
				{ pdfUrl: '/files/uploads/inst_1/materials/guia.pdf' },
				{ pdfUrl: '/files/uploads/inst_1/questions/q1.png' },
			],
			activityOtherRows: [],
		});

		const result = await harness.service.cleanupFilesByYear({
			year: 2024,
			dryRun: false,
			instituteId: 1,
		});

		expect(result.deletedCount).toBe(1);
		expect(harness.deletedPaths).toEqual(['inst_1/2024/evidences/ev-2024.pdf']);
	});
});
