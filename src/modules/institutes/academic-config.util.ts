import {
	AcademicConfig,
	AcademicYearConfig,
	DEFAULT_ACADEMIC_CONFIG,
	PerformanceLevel,
	PerformanceLevelsConfig,
} from './institute.entity';

export type PerformanceLevelKey = 'bajo' | 'basico' | 'alto' | 'superior';

export const PERFORMANCE_LEVEL_KEYS: PerformanceLevelKey[] = [
	'bajo',
	'basico',
	'alto',
	'superior',
];

export interface ResolvedPerformanceLevel extends PerformanceLevel {
	key: PerformanceLevelKey;
	shortLabel: string;
}

export function getAcademicYearConfig(
	config: AcademicConfig | null | undefined,
	year: number | string,
): AcademicYearConfig {
	const historico = config?.historyByYear?.[String(year)];
	if (historico) return { ...(config || {}), ...historico };
	return config || DEFAULT_ACADEMIC_CONFIG;
}

export function getPerformanceLevels(
	config: AcademicConfig | null | undefined,
	year: number | string,
): PerformanceLevelsConfig {
	const configurados = getAcademicYearConfig(config, year)?.performanceLevels;
	const defaults = DEFAULT_ACADEMIC_CONFIG.performanceLevels as PerformanceLevelsConfig;
	return {
		bajo: { ...defaults.bajo, ...(configurados?.bajo || {}) },
		basico: { ...defaults.basico, ...(configurados?.basico || {}) },
		alto: { ...defaults.alto, ...(configurados?.alto || {}) },
		superior: { ...defaults.superior, ...(configurados?.superior || {}) },
	};
}

export function shortPerformanceLabel(level: PerformanceLevel, key: PerformanceLevelKey): string {
	const etiqueta = String(level?.label || '').trim();
	const ultima = etiqueta.split(/\s+/).pop() || key;
	return ultima.toUpperCase();
}

export function resolvePerformanceLevel(
	average: number | null | undefined,
	config: AcademicConfig | null | undefined,
	year: number | string,
): ResolvedPerformanceLevel | null {
	const numero = Number(average);
	if (average == null || !Number.isFinite(numero)) return null;
	const niveles = getPerformanceLevels(config, year);
	const orden: PerformanceLevelKey[] = ['superior', 'alto', 'basico', 'bajo'];
	for (const key of orden) {
		const nivel = niveles[key];
		const minimo = Number(nivel.min);
		if (Number.isFinite(minimo) && numero >= minimo) {
			return { key, ...nivel, shortLabel: shortPerformanceLabel(nivel, key) };
		}
	}
	const bajo = niveles.bajo;
	return { key: 'bajo', ...bajo, shortLabel: shortPerformanceLabel(bajo, 'bajo') };
}

function formatoRango(valor: number | string): string {
	const numero = Number(valor);
	return Number.isFinite(numero) ? numero.toFixed(1) : '-';
}

export function formatPerformanceScale(
	config: AcademicConfig | null | undefined,
	year: number | string,
): string {
	const niveles = getPerformanceLevels(config, year);
	return PERFORMANCE_LEVEL_KEYS.map((key) => {
		const nivel = niveles[key];
		return `${shortPerformanceLabel(nivel, key)}: ${formatoRango(nivel.min)} - ${formatoRango(nivel.max)}`;
	}).join('  ·  ');
}
