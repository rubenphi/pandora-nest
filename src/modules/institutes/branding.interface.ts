/** Plan 25: identidad institucional local, sin servicios externos ni QR. */
export interface BrandingWatermark {
	mode: 'none' | 'text' | 'image';
	text?: string | null;
	path?: string | null;
	opacity?: number;
	rotation?: number;
	scale?: number;
	repeat?: boolean;
}

export interface BrandingSignatures {
	rector?: string | null;
	director?: string | null;
}

export interface BrandingApplyTo {
	officialReports?: boolean;
	annualReports?: boolean;
	sheets?: boolean;
	lists?: boolean;
	lessonPlans?: boolean;
	generatedReports?: boolean;
}

export interface BrandingConfig {
	logoPath?: string | null;
	watermark?: BrandingWatermark;
	primaryColor?: string | null;
	secondaryColor?: string | null;
	municipality?: string | null;
	website?: string | null;
	accessKey?: string | null;
	daneCode?: string | null;
	nit?: string | null;
	icfesCode?: string | null;
	resolutionText?: string | null;
	jornada?: string | null;
	address?: string | null;
	phone?: string | null;
	rectorName?: string | null;
	rectorDocument?: string | null;
	rectorTitle?: string | null;
	secretaryName?: string | null;
	secretaryDocument?: string | null;
	secretaryTitle?: string | null;
	signatures?: BrandingSignatures;
	applyTo?: BrandingApplyTo;
}

export const DEFAULT_BRANDING_CONFIG: BrandingConfig = {
	logoPath: null,
	watermark: {
		mode: 'none',
		text: null,
		path: null,
		opacity: 0.12,
		rotation: -35,
		scale: 0.8,
		repeat: true,
	},
	primaryColor: null,
	secondaryColor: null,
	municipality: null,
	website: null,
	accessKey: null,
	daneCode: null,
	nit: null,
	icfesCode: null,
	resolutionText: null,
	jornada: null,
	address: null,
	phone: null,
	rectorName: null,
	rectorDocument: null,
	rectorTitle: null,
	secretaryName: null,
	secretaryDocument: null,
	secretaryTitle: null,
	signatures: { rector: null, director: null },
	applyTo: {
		officialReports: true,
		annualReports: true,
		sheets: true,
		lists: true,
		lessonPlans: true,
		generatedReports: true,
	},
};

export type BrandingAssetType =
	| 'logo'
	| 'watermark'
	| 'signatureRector'
	| 'signatureDirector';
