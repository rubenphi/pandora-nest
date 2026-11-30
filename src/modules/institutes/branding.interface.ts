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
