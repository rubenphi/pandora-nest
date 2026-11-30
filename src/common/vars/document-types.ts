/**
 * Tipos de documento aceptados por la plataforma.
 *
 * Los valores y las etiquetas son exactamente los del select #iTDoc:
 * 0 DI, 1 RC, 2 TI, 3 CC, 4 CE, 5 NIP, 6 NUIP, 7 PPT, 8 NES.
 */
export const DOCUMENT_TYPES = [
	{ value: '0', label: 'DI' }, // Documento de Identidad
	{ value: '1', label: 'RC' }, // Registro Civil
	{ value: '2', label: 'TI' }, // Tarjeta de Identidad
	{ value: '3', label: 'CC' }, // Cédula de Ciudadanía
	{ value: '4', label: 'CE' }, // Cédula de Extranjería
	{ value: '5', label: 'NIP' }, // Número de Identificación Personal
	{ value: '6', label: 'NUIP' }, // Número Único de Identificación Personal
	{ value: '7', label: 'PPT' }, // Permiso de Protección Temporal
	{ value: '8', label: 'NES' }, // Número Establecido Secretaría Educación
] as const;

export const DOCUMENT_TYPE_VALUES = DOCUMENT_TYPES.map((type) => type.value);

/** Tipo aplicado por defecto mientras los datos históricos se normalizan. */
export const DEFAULT_DOCUMENT_TYPE = '2'; // TI

/**
 * Normaliza el tipo recibido (los selects envían cadenas, pero los importadores
 * pueden entregar números). Los valores no reconocidos caen en TI.
 */
export function normalizeDocumentType(value?: string | number | null): string {
	if (value === undefined || value === null || value === '') {
		return DEFAULT_DOCUMENT_TYPE;
	}
	const normalized = String(value).trim();
	return DOCUMENT_TYPE_VALUES.includes(normalized as (typeof DOCUMENT_TYPE_VALUES)[number])
		? normalized
		: DEFAULT_DOCUMENT_TYPE;
}

/** Sigla legible para PDFs y listados (p. ej. `TI`). */
export function documentTypeLabel(value?: string | number | null): string {
	const normalized = normalizeDocumentType(value);
	return DOCUMENT_TYPES.find((type) => type.value === normalized)?.label || '';
}
