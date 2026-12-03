/**
 * Reglas de cálculo del reporte anual (plan 03).
 *
 - Nota final por asignatura = media aritmética de sus 4 periodos.
 - Promedio general = suma de notas finales de asignaturas / número de asignaturas.
 - Todas las asignaturas valen lo mismo (sin IHS). Escala 1.0–5.0, 2 decimales.
 */

export interface PeriodGrade {
	periodId: number;
	grade: number | null | undefined;
}

export interface AreaAnnualInput {
	areaId: number;
	areaName?: string;
	periods: PeriodGrade[];
}

export interface AreaAnnualResult {
	areaId: number;
	areaName?: string;
	finalGrade: number | null;
	missingPeriodIds: number[];
}

export interface AnnualAverageResult {
	promedio: number | null;
	missingAreaIds: number[];
}

export interface RankableStudent {
	studentId: number;
	promedio: number | null;
}

export function round2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Nota final de una asignatura: media de los 4 periodos. Si falta uno, no se inventa nota. */
export function calcularNotaFinalArea(input: AreaAnnualInput): AreaAnnualResult {
	const missingPeriodIds = input.periods
		.filter((p) => p.grade === null || p.grade === undefined || Number.isNaN(Number(p.grade)))
		.map((p) => p.periodId);

	if (missingPeriodIds.length > 0) {
		return {
			areaId: input.areaId,
			areaName: input.areaName,
			finalGrade: null,
			missingPeriodIds,
		};
	}

	const notas = input.periods.map((p) => Number(p.grade));
	const suma = notas.reduce((total, nota) => total + nota, 0);

	return {
		areaId: input.areaId,
		areaName: input.areaName,
		finalGrade: round2(suma / notas.length),
		missingPeriodIds: [],
	};
}

/** Promedio general: suma de notas finales / número de asignaturas. */
export function calcularPromedioGeneral(areas: AreaAnnualResult[]): AnnualAverageResult {
	const missingAreaIds = areas.filter((a) => a.finalGrade === null).map((a) => a.areaId);
	if (missingAreaIds.length > 0 || areas.length === 0) {
		return { promedio: null, missingAreaIds };
	}

	const validas = areas as Array<AreaAnnualResult & { finalGrade: number }>;
	const suma = validas.reduce((total, area) => total + area.finalGrade, 0);
	return { promedio: round2(suma / validas.length), missingAreaIds: [] };
}

/**
 * Puestos con empate compartido y salto (1, 2, 2, 4).
 * Los estudiantes sin promedio quedan sin puesto.
 */
export function asignarPuestos<T extends RankableStudent>(estudiantes: T[]): Map<number, number> {
	const puestos = new Map<number, number>();
	const conPromedio = estudiantes
		.filter((e) => e.promedio !== null && Number.isFinite(Number(e.promedio)))
		.map((e) => ({ studentId: e.studentId, promedio2: round2(Number(e.promedio)) }))
		.sort((a, b) => b.promedio2 - a.promedio2);

	conPromedio.forEach((estudiante, indice) => {
		if (indice === 0 || estudiante.promedio2 !== conPromedio[indice - 1].promedio2) {
			puestos.set(estudiante.studentId, indice + 1);
		} else {
			puestos.set(estudiante.studentId, puestos.get(conPromedio[indice - 1].studentId) as number);
		}
	});

	return puestos;
}
