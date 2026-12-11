import { ForbiddenException } from '@nestjs/common';
import { canManageInstitute, isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { InstitutesService } from './institutes.service';
import { InstituteBrandingService } from './institute-branding.service';

describe('SuperAdmin multi-institución y edición de institución', () => {
	describe('tenant.util helpers', () => {
		it('reconoce a SuperAdmin y Admin como administradores globales', () => {
			expect(isGlobalAdmin({ rol: Role.SuperAdmin })).toBe(true);
			expect(isGlobalAdmin({ rol: Role.Admin })).toBe(true);
			expect(isGlobalAdmin({ rol: Role.Director })).toBe(false);
			expect(isGlobalAdmin({ rol: Role.Teacher })).toBe(false);
		});

		it('permite a SuperAdmin gestionar cualquier institución y a Director solo la propia', () => {
			expect(canManageInstitute({ rol: Role.SuperAdmin, institute: { id: 1 } }, 1)).toBe(true);
			expect(canManageInstitute({ rol: Role.SuperAdmin, institute: { id: 1 } }, 2)).toBe(true);
			expect(canManageInstitute({ rol: Role.Director, institute: { id: 1 } }, 1)).toBe(true);
			expect(canManageInstitute({ rol: Role.Director, institute: { id: 1 } }, 2)).toBe(false);
			expect(canManageInstitute({ rol: Role.Teacher, institute: { id: 1 } }, 1)).toBe(false);
		});
	});

	describe('InstitutesService.updateInstitute', () => {
		const mockInstRepo: any = {
			preload: jest.fn(async (data) => ({ ...data })),
			save: jest.fn(async (inst) => inst),
		};
		const mockUserRepo: any = {};
		const mockUserToCourseRepo: any = {};
		const service = new InstitutesService(
			mockInstRepo,
			mockUserRepo,
			mockUserToCourseRepo,
		);

		beforeEach(() => {
			jest.clearAllMocks();
		});

		it('permite a SuperAdmin actualizar su institución vinculada y otra institución', async () => {
			const superAdmin: any = { id: 1, rol: Role.SuperAdmin, institute: { id: 1 } };
			const resOwn = await service.updateInstitute(
				1,
				{ name: 'Institución Propia Editada' },
				superAdmin,
			);
			expect(resOwn.name).toBe('Institución Propia Editada');

			const resOther = await service.updateInstitute(
				5,
				{ name: 'Otra Institución' },
				superAdmin,
			);
			expect(resOther.name).toBe('Otra Institución');
		});

		it('rechaza con ForbiddenException a Director de otra institución o Teacher', async () => {
			const otherDirector: any = { id: 2, rol: Role.Director, institute: { id: 2 } };
			await expect(
				service.updateInstitute(1, { name: 'X' }, otherDirector),
			).rejects.toThrow(ForbiddenException);

			const teacher: any = { id: 3, rol: Role.Teacher, institute: { id: 1 } };
			await expect(
				service.updateInstitute(1, { name: 'X' }, teacher),
			).rejects.toThrow(ForbiddenException);
		});
	});

	describe('InstituteBrandingService', () => {
		it('permite a SuperAdmin actualizar branding de cualquier institución', async () => {
			const instRepo: any = {
				findOne: jest.fn(async () => ({ id: 1, brandingConfig: {} })),
				save: jest.fn(async (inst) => inst),
			};
			const auditRepo: any = {
				create: jest.fn((x) => x),
				save: jest.fn(async (x) => x),
			};
			const filesService: any = {
				getUploadDir: () => 'C:/tmp/uploads',
			};
			const brandingService = new InstituteBrandingService(
				instRepo,
				auditRepo,
				filesService,
			);

			const superAdmin: any = { id: 1, rol: Role.SuperAdmin, institute: { id: 1 } };
			const res = await brandingService.updateBranding(
				1,
				{ municipality: 'Bogotá' },
				superAdmin,
			);
			expect(res.config.municipality).toBe('Bogotá');
		});
	});
});
