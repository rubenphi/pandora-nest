export interface PlanDefinition {
	code: string;
	name: string;
	description: string;
	priceMonthlyCop: number;
	priceYearlyCop: number;
	allowCloudSync: boolean;
	allowCloudDbSync?: boolean;
	allowCloudFileSync?: boolean;
	allowLanServer: boolean;
	maxTeachers: number | null; // null = unlimited
	maxStorageBytes: number;
	maxAiCreditsPerMonth: number;
	aiCreditsIsOneTime?: boolean;
	isAddon?: boolean;
}

const GB = 1024 * 1024 * 1024;

export const PLAN_CATALOG: Record<string, PlanDefinition> = {
	FREE_TRIAL: {
		code: 'FREE_TRIAL',
		name: 'Prueba Gratuita (6 meses)',
		description:
			'Prueba completa para rectores y docentes: hasta 50 docentes, Servidor LAN, sync de datos en nube (sin archivos) y 40 llamados de IA de prueba. Al vencer pasa a Solo Lectura + Exportación.',
		priceMonthlyCop: 0,
		priceYearlyCop: 0,
		allowCloudSync: true,
		allowCloudDbSync: true,
		allowCloudFileSync: false,
		allowLanServer: true,
		maxTeachers: 50,
		maxStorageBytes: 0,
		maxAiCreditsPerMonth: 40,
		aiCreditsIsOneTime: true,
	},
	LOCAL_TEACHER: {
		code: 'LOCAL_TEACHER',
		name: 'Local / Rural',
		description: 'Docente 100% offline en dispositivo propio.',
		priceMonthlyCop: 6000,
		priceYearlyCop: 55000,
		allowCloudSync: false,
		allowLanServer: false,
		maxTeachers: 1,
		maxStorageBytes: 0,
		maxAiCreditsPerMonth: 0,
	},
	CLOUD_TEACHER_3G: {
		code: 'CLOUD_TEACHER_3G',
		name: 'Docente Nube',
		description: 'Docente individual con sync BD ilimitada + 3 GB en nube.',
		priceMonthlyCop: 12000,
		priceYearlyCop: 110000,
		allowCloudSync: true,
		allowLanServer: false,
		maxTeachers: 1,
		maxStorageBytes: 3 * GB,
		maxAiCreditsPerMonth: 70,
	},
	CLOUD_TEACHER_10G: {
		code: 'CLOUD_TEACHER_10G',
		name: 'Docente Nube Plus',
		description:
			'Docente individual con múltiples asignaturas + 10 GB en nube.',
		priceMonthlyCop: 19000,
		priceYearlyCop: 180000,
		allowCloudSync: true,
		allowLanServer: false,
		maxTeachers: 1,
		maxStorageBytes: 10 * GB,
		maxAiCreditsPerMonth: 140,
	},
	LAN_SCHOOL: {
		code: 'LAN_SCHOOL',
		name: 'Institución LAN',
		description:
			'Servidor local en el colegio; varios docentes/admins sin nube.',
		priceMonthlyCop: 49000,
		priceYearlyCop: 490000,
		allowCloudSync: false,
		allowLanServer: true,
		maxTeachers: null,
		maxStorageBytes: 0,
		maxAiCreditsPerMonth: 150,
	},
	CLOUD_SCHOOL_20G: {
		code: 'CLOUD_SCHOOL_20G',
		name: 'Colegio Nube Starter',
		description: 'Institución pequeña con sync nube, híbrido LAN + 20 GB.',
		priceMonthlyCop: 89000,
		priceYearlyCop: 890000,
		allowCloudSync: true,
		allowLanServer: true,
		maxTeachers: null,
		maxStorageBytes: 20 * GB,
		maxAiCreditsPerMonth: 450,
	},
	CLOUD_SCHOOL_60G: {
		code: 'CLOUD_SCHOOL_60G',
		name: 'Colegio Nube Pro',
		description: 'Institución mediana con sync nube, híbrido LAN + 60 GB.',
		priceMonthlyCop: 199000,
		priceYearlyCop: 1990000,
		allowCloudSync: true,
		allowLanServer: true,
		maxTeachers: null,
		maxStorageBytes: 60 * GB,
		maxAiCreditsPerMonth: 1000,
	},
	CLOUD_SCHOOL_150G: {
		code: 'CLOUD_SCHOOL_150G',
		name: 'Colegio Nube Grande',
		description: 'Institución grande / múltiples sedes + 150 GB en nube.',
		priceMonthlyCop: 390000,
		priceYearlyCop: 3900000,
		allowCloudSync: true,
		allowLanServer: true,
		maxTeachers: null,
		maxStorageBytes: 150 * GB,
		maxAiCreditsPerMonth: 2400,
	},
	ADDON_STORAGE_20G: {
		code: 'ADDON_STORAGE_20G',
		name: 'Add-on +20 GB',
		description: 'Paquete extra acumulable de 20 GB para planes nube.',
		priceMonthlyCop: 35000,
		priceYearlyCop: 420000,
		allowCloudSync: true,
		allowLanServer: false,
		maxTeachers: null,
		maxStorageBytes: 20 * GB,
		maxAiCreditsPerMonth: 0,
		isAddon: true,
	},
	BETA_TESTER_1Y: {
		code: 'BETA_TESTER_1Y',
		name: 'Beta Tester (1 año gratis)',
		description:
			'1 año gratis por participar en el programa de pruebas: hasta 50 docentes, Servidor LAN, sync BD y 3 GB en nube.',
		priceMonthlyCop: 0,
		priceYearlyCop: 0,
		allowCloudSync: true,
		allowCloudDbSync: true,
		allowCloudFileSync: true,
		allowLanServer: true,
		maxTeachers: 50,
		maxStorageBytes: 3 * GB,
		maxAiCreditsPerMonth: 80,
	},
};

export const TEACHER_ROLES = ['teacher', 'coordinator', 'admin', 'director'];
