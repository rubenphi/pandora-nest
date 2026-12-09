import {
	asignarPuestos,
	calcularNotaFinalArea,
	calcularPromedioGeneral,
	round2,
} from './annual-report.util';

describe('annual-report.util (plan 03)', () => {
	it('redondea a 2 decimales', () => {
		expect(round2(3.925)).toBe(3.93);
		expect(round2(4.3)).toBe(4.3);
	});

	it('calcula la nota final de una asignatura como media de sus 4 periodos', () => {
		const resultado = calcularNotaFinalArea({
			areaId: 1,
			areaName: 'Matemáticas',
			periods: [
				{ periodId: 1, grade: 3.5 },
				{ periodId: 2, grade: 4 },
				{ periodId: 3, grade: 4.2 },
				{ periodId: 4, grade: 3.8 },
			],
		});

		expect(resultado.finalGrade).toBe(3.88);
		expect(resultado.missingPeriodIds).toEqual([]);
	});

	it('no inventa nota cuando falta un periodo', () => {
		const resultado = calcularNotaFinalArea({
			areaId: 2,
			periods: [
				{ periodId: 1, grade: 4 },
				{ periodId: 2, grade: null },
				{ periodId: 3, grade: 3.5 },
				{ periodId: 4, grade: 4 },
			],
		});

		expect(resultado.finalGrade).toBeNull();
		expect(resultado.missingPeriodIds).toEqual([2]);
	});

	it('calcula el promedio general sin ponderar por IHS', () => {
		const resultado = calcularPromedioGeneral([
			{ areaId: 1, finalGrade: 4, missingPeriodIds: [] },
			{ areaId: 2, finalGrade: 3.5, missingPeriodIds: [] },
			{ areaId: 3, finalGrade: 3, missingPeriodIds: [] },
		]);

		expect(resultado.promedio).toBe(3.5);
	});

	it('marca el promedio como no disponible si falta nota en alguna asignatura', () => {
		const resultado = calcularPromedioGeneral([
			{ areaId: 1, finalGrade: 4, missingPeriodIds: [] },
			{ areaId: 2, finalGrade: null, missingPeriodIds: [3] },
		]);

		expect(resultado.promedio).toBeNull();
		expect(resultado.missingAreaIds).toEqual([2]);
	});

	it('asigna puestos compartidos sin salto en caso de empate', () => {
		const puestos = asignarPuestos([
			{ studentId: 1, promedio: 4.5 },
			{ studentId: 2, promedio: 4 },
			{ studentId: 3, promedio: 4 },
			{ studentId: 4, promedio: 3.8 },
			{ studentId: 5, promedio: null },
		]);

		expect(puestos.get(1)).toBe(1);
		expect(puestos.get(2)).toBe(2);
		expect(puestos.get(3)).toBe(2);
		expect(puestos.get(4)).toBe(3);
		expect(puestos.has(5)).toBe(false);
	});

	it('comparte puesto con exactitud de 2 decimales sin salto en múltiples empates', () => {
		const puestos = asignarPuestos([
			{ studentId: 1, promedio: 5 },
			{ studentId: 2, promedio: 5.004 },
			{ studentId: 3, promedio: 4.301 },
			{ studentId: 4, promedio: 4.299 },
			{ studentId: 5, promedio: 4 },
			{ studentId: 6, promedio: 4 },
		]);

		expect(puestos.get(1)).toBe(1);
		expect(puestos.get(2)).toBe(1);
		expect(puestos.get(3)).toBe(2);
		expect(puestos.get(4)).toBe(2);
		expect(puestos.get(5)).toBe(3);
		expect(puestos.get(6)).toBe(3);
	});
});
