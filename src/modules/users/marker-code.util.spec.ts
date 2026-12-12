import { EntityManager } from 'typeorm';
import {
	MAX_MARKER_CODE,
	allocateNextMarkerCode,
	isStudentRole,
	releaseGraduatedMarkerCodes,
} from './marker-code.util';

function createMockQueryBuilder(results: {
	getRawOne?: any;
	getRawMany?: any[];
	getMany?: any[];
	execute?: any;
}) {
	const qb: any = {
		withDeleted: jest.fn().mockReturnThis(),
		select: jest.fn().mockReturnThis(),
		addSelect: jest.fn().mockReturnThis(),
		where: jest.fn().mockReturnThis(),
		andWhere: jest.fn().mockReturnThis(),
		update: jest.fn().mockReturnThis(),
		set: jest.fn().mockReturnThis(),
		getRawOne: jest.fn().mockResolvedValue(results.getRawOne ?? null),
		getRawMany: jest.fn().mockResolvedValue(results.getRawMany ?? []),
		getMany: jest.fn().mockResolvedValue(results.getMany ?? []),
		execute: jest.fn().mockResolvedValue(results.execute ?? { affected: 0 }),
	};
	return qb;
}

describe('marker-code.util', () => {
	it('identifica roles de estudiante correctamente', () => {
		expect(isStudentRole('student')).toBe(true);
		expect(isStudentRole('user')).toBe(true);
		expect(isStudentRole('teacher')).toBe(false);
		expect(isStudentRole('admin')).toBe(false);
		expect(isStudentRole(null)).toBe(false);
	});

	it('asigna markerCode secuencial cuando está por debajo de MAX_MARKER_CODE', async () => {
		const qb = createMockQueryBuilder({ getRawOne: { maxCode: 41 } });
		const manager = {
			getRepository: jest.fn().mockReturnValue({
				createQueryBuilder: jest.fn().mockReturnValue(qb),
			}),
		} as unknown as EntityManager;

		const code = await allocateNextMarkerCode(manager, 7);
		expect(code).toBe(42);
	});

	it('recicla el primer hueco libre al alcanzar MAX_MARKER_CODE', async () => {
		const maxQb = createMockQueryBuilder({
			getRawOne: { maxCode: MAX_MARKER_CODE },
		});
		// releaseGraduatedMarkerCodes -> sin candidatos
		const candidatesQb = createMockQueryBuilder({ getMany: [] });
		// usedRows: ocupa 1, 2 y 4 (deja 3 libre)
		const usedQb = createMockQueryBuilder({
			getRawMany: [{ markerCode: 1 }, { markerCode: 2 }, { markerCode: 4 }],
		});

		const userCreateQb = jest
			.fn()
			.mockReturnValueOnce(maxQb)
			.mockReturnValueOnce(candidatesQb)
			.mockReturnValueOnce(usedQb);

		const manager = {
			getRepository: jest.fn().mockReturnValue({
				createQueryBuilder: userCreateQb,
			}),
		} as unknown as EntityManager;

		const code = await allocateNextMarkerCode(manager, 3);
		expect(code).toBe(3);
	});

	it('libera códigos de egresados pero protege retirados/matriculados', async () => {
		const candidatesQb = createMockQueryBuilder({
			getMany: [{ id: 10 }, { id: 11 }, { id: 12 }],
		});
		// 11 tiene matrícula RETIRADO (protegido)
		const protectedQb = createMockQueryBuilder({
			getRawMany: [{ userId: 11 }],
		});
		// 10 y 11 tienen matrícula EGRESADO
		const graduatedQb = createMockQueryBuilder({
			getRawMany: [{ userId: 10 }, { userId: 11 }],
		});
		// 12 tiene soft-delete
		const softDeletedQb = createMockQueryBuilder({
			getRawMany: [{ id: 12 }],
		});
		const updateQb = createMockQueryBuilder({ execute: { affected: 2 } });

		const userCreateQb = jest
			.fn()
			.mockReturnValueOnce(candidatesQb)
			.mockReturnValueOnce(softDeletedQb)
			.mockReturnValueOnce(updateQb);

		const utcCreateQb = jest
			.fn()
			.mockReturnValueOnce(protectedQb)
			.mockReturnValueOnce(graduatedQb);

		const manager = {
			getRepository: jest.fn((entity: any) => {
				if (entity?.name === 'User') {
					return { createQueryBuilder: userCreateQb };
				}
				return { createQueryBuilder: utcCreateQb };
			}),
		} as unknown as EntityManager;

		const released = await releaseGraduatedMarkerCodes(manager);
		expect(released).toBe(2);
		expect(updateQb.where).toHaveBeenCalledWith('id IN (:...toReleaseIds)', {
			toReleaseIds: [10, 12],
		});
	});
});
