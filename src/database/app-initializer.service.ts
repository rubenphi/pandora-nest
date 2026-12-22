import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../modules/users/user.entity';
import { Institute } from '../modules/institutes/institute.entity';
import { Role } from '../modules/auth/roles.decorator';
import { SurveyTemplate } from '../modules/surveys/survey-template.entity';
import { compare, hash } from 'bcryptjs';
import { DEFAULT_DOCUMENT_TYPE } from '../common/vars/document-types';
import {
	MAX_MARKER_CODE,
	releaseGraduatedMarkerCodes,
} from '../modules/users/marker-code.util';

@Injectable()
export class AppInitializerService implements OnApplicationBootstrap {
	private readonly logger = new Logger(AppInitializerService.name);

	constructor(
		private readonly dataSource: DataSource,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
		@InjectRepository(SurveyTemplate)
		private readonly templateRepository: Repository<SurveyTemplate>,
	) {}

	async onApplicationBootstrap() {
		// Debe ir antes de cualquier consulta a `user`: la entidad ya incluye
		// document/documentType y una BD antigua aún no tiene esas columnas.
		try {
			await this.ensureUserDocumentColumns();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las columnas de documento de user:', error);
		}

		try {
			const count = await this.userRepository.count();
			this.logger.log(`Total usuarios en base de datos: ${count}`);

			if (count === 0) {
				this.logger.log(
					'Base de datos vacía detectada. Inicializando datos por defecto para primer uso...',
				);
				await this.seedInitialData();
			} else {
				// Asegurar que el usuario ADM001 tenga contraseña 'admin' válida aunque haya sido doble-hasheada previamente
				const admin = await this.userRepository
					.createQueryBuilder('user')
					.where('user.code = :code OR user.email = :email', {
						code: 'ADM001',
						email: 'admin@pandora.local',
					})
					.addSelect('user.password')
					.getOne();

				if (admin) {
					const isPasswordValid = await compare('admin', admin.password);
					if (!isPasswordValid) {
						this.logger.log('Restableciendo contraseña para administrador ADM001...');
						const fixedHash = await hash('admin', 10);
						await this.userRepository.update(admin.id, { password: fixedHash });
					}
				} else {
					// En caso de usar la base de datos de PC donde el admin original tiene otra clave personal,
					// asegurar que ADM001 / admin siempre esté disponible como usuario de acceso rápido:
					const institute = await this.instituteRepository.findOne({ where: {} });
					const newAdmin = this.userRepository.create({
						name: 'Administrador',
						lastName: 'Pandora',
						email: 'admin@pandora.local',
						code: 1,
						document: 'ADM001',
						documentType: DEFAULT_DOCUMENT_TYPE,
						password: 'admin',
						rol: Role.Admin,
						exist: true,
						institute: institute || undefined,
					});
					await this.userRepository.save(newAdmin);
					this.logger.log('Usuario ADM001 asegurado en la base de datos.');
				}
			}
		} catch (error) {
			this.logger.error(
				'Error al verificar inicialización de la base de datos:',
				error,
			);
		}

		try {
			await this.ensureQuizScansTable();
		} catch (error) {
			this.logger.warn('No se pudo verificar la tabla quiz_scans:', error);
		}

		try {
			await this.ensureSurveyTables();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las tablas de encuestas:', error);
		}

		try {
			await this.ensureSurveySessionColumns();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las columnas de survey_sessions:', error);
		}

		try {
			await this.ensureGradeColumns();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las columnas de grade:', error);
		}

		try {
			await this.ensureActivityColumns();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las columnas de activities:', error);
		}

		try {
			await this.ensureAttendanceTables();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las tablas de asistencia:', error);
		}

		try {
			await this.ensureAttendanceSessionColumns();
		} catch (error) {
			this.logger.warn('No se pudo verificar la columna attendance_sessions.startTime:', error);
		}

		try {
			await this.ensureLessonPlanTables();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las tablas de lesson plans:', error);
		}

		try {
			await this.ensureInstituteColumns();
		} catch (error) {
			this.logger.warn('No se pudieron verificar las columnas de institute:', error);
		}

		try {
			await this.normalizeCourseDirectorRole();
		} catch (error) {
			this.logger.warn('No se pudo normalizar el rol directorCurso:', error);
		}

		// Debe ir antes de cualquier consulta a user_to_course con la entidad:
		// las bases existentes no ejecutan migraciones al arrancar.
		try {
			await this.ensureEnrollmentStatusColumn();
		} catch (error) {
			this.logger.warn('No se pudo verificar la columna user_to_course.enrollmentStatus:', error);
		}

		try {
			await this.ensureUserMarkerCodeColumn();
		} catch (error) {
			this.logger.warn('No se pudo verificar la columna user.markerCode:', error);
		}

		try {
			await this.ensurePeriodReportSheetStudentJudgmentCode();
		} catch (error) {
			this.logger.warn('No se pudo verificar la columna period_report_sheet_student.judgmentCode:', error);
		}

		try {
			await this.ensurePeriodReportSheetStudentRemedialGrade();
		} catch (error) {
			this.logger.warn('No se pudo verificar la columna period_report_sheet_student.remedialGrade:', error);
		}

		try {
			await this.ensureReportCodeBanks();
		} catch (error) {
			this.logger.warn('No se pudo verificar bancos de códigos de reportes:', error);
		}

		try {
			await this.ensureInstituteSubscriptionsTable();
		} catch (error) {
			this.logger.warn('No se pudo verificar la tabla institute_subscriptions:', error);
		}

		try {
			await this.ensureUserGuardianTable();
		} catch (error) {
			this.logger.warn('No se pudo verificar la tabla user_guardian:', error);
		}
	}

	/**
	 * Plan 03: garantiza `enrollmentStatus` en bases existentes y migra todo
	 * registro inactivo a RETIRADO. Idempotente: no sobrescribe estados ya marcados.
	 */
	private async ensureEnrollmentStatusColumn() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('user_to_course');
			if (!table) return;

			if (!table.findColumnByName('enrollmentStatus')) {
				const esPostgres = this.dataSource.options.type === 'postgres';
				await queryRunner.query(
					`ALTER TABLE "user_to_course" ADD COLUMN "enrollmentStatus" varchar(20) NOT NULL DEFAULT 'MATRICULADO'`,
				);
				this.logger.log('Columna user_to_course.enrollmentStatus agregada.');
				await queryRunner.query(
					`UPDATE "user_to_course" SET "enrollmentStatus" = 'RETIRADO' WHERE "active" = ${esPostgres ? 'false' : '0'}`,
				);
			}
		} finally {
			await queryRunner.release();
		}
	}

	/**
	 * Garantiza la columna `user.markerCode`, su índice único por institución,
	 * libera códigos de egresados y asigna códigos a estudiantes existentes.
	 * Idempotente y compatible con PostgreSQL y SQLite.
	 */
	private async ensureUserMarkerCodeColumn() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('user');
			if (!table) return;

			if (!table.findColumnByName('markerCode')) {
				await queryRunner.query(
					`ALTER TABLE "user" ADD COLUMN "markerCode" integer`,
				);
				this.logger.log('Columna user.markerCode agregada.');
			}

			await queryRunner.query(
				`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_institute_marker_code" ON "user" ("instituteId", "markerCode") WHERE "markerCode" IS NOT NULL`,
			);
		} finally {
			await queryRunner.release();
		}

		await releaseGraduatedMarkerCodes(this.dataSource.manager);

		// Backfill de estudiantes activos sin markerCode (preserva id <= 65280 si está libre)
		const pendingRows: Array<{ id: number; instituteId: number }> =
			await this.userRepository
				.createQueryBuilder('u')
				.select('u.id', 'id')
				.addSelect('u.instituteId', 'instituteId')
				.where('u.markerCode IS NULL')
				.andWhere('u.instituteId IS NOT NULL')
				.andWhere('u.rol IN (:...roles)', { roles: ['student', 'user'] })
				.orderBy('u.instituteId', 'ASC')
				.addOrderBy('u.id', 'ASC')
				.getRawMany();

		if (pendingRows.length === 0) return;

		const usedByInstitute = new Map<number, { used: Set<number>; max: number }>();
		const existingRows: Array<{ instituteId: number; markerCode: number }> =
			await this.userRepository
				.createQueryBuilder('u')
				.withDeleted()
				.select('u.instituteId', 'instituteId')
				.addSelect('u.markerCode', 'markerCode')
				.where('u.instituteId IS NOT NULL')
				.andWhere('u.markerCode IS NOT NULL')
				.getRawMany();

		for (const row of existingRows) {
			const instId = Number(row.instituteId);
			const code = Number(row.markerCode);
			let entry = usedByInstitute.get(instId);
			if (!entry) {
				entry = { used: new Set<number>(), max: 0 };
				usedByInstitute.set(instId, entry);
			}
			entry.used.add(code);
			if (code > entry.max) entry.max = code;
		}

		await this.dataSource.transaction(async (manager) => {
			for (const row of pendingRows) {
				const userId = Number(row.id);
				const instId = Number(row.instituteId);
				let entry = usedByInstitute.get(instId);
				if (!entry) {
					entry = { used: new Set<number>(), max: 0 };
					usedByInstitute.set(instId, entry);
				}

				let assigned: number | null = null;
				if (userId >= 1 && userId <= MAX_MARKER_CODE && !entry.used.has(userId)) {
					assigned = userId;
				} else if (entry.max < MAX_MARKER_CODE) {
					assigned = entry.max + 1;
					while (assigned <= MAX_MARKER_CODE && entry.used.has(assigned)) {
						assigned += 1;
					}
					if (assigned > MAX_MARKER_CODE) assigned = null;
				}

				if (assigned === null) {
					for (let c = 1; c <= MAX_MARKER_CODE; c += 1) {
						if (!entry.used.has(c)) {
							assigned = c;
							break;
						}
					}
				}

				if (assigned === null) continue;

				entry.used.add(assigned);
				if (assigned > entry.max) entry.max = assigned;

				await manager
					.createQueryBuilder()
					.update(User)
					.set({ markerCode: assigned })
					.where('id = :id', { id: userId })
					.execute();
			}
		});

		this.logger.log(
			`Backfill de markerCode completado para ${pendingRows.length} estudiantes.`,
		);
	}

	private async ensurePeriodReportSheetStudentJudgmentCode() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('period_report_sheet_student');
			if (!table) return;
			if (!table.findColumnByName('judgmentCode')) {
				await queryRunner.query(
					`ALTER TABLE "period_report_sheet_student" ADD COLUMN "judgmentCode" integer`,
				);
				this.logger.log('Columna period_report_sheet_student.judgmentCode agregada.');
			}
			if (!table.findColumnByName('judgmentCode2')) {
				await queryRunner.query(
					`ALTER TABLE "period_report_sheet_student" ADD COLUMN "judgmentCode2" integer`,
				);
				this.logger.log('Columna period_report_sheet_student.judgmentCode2 agregada.');
			}
		} finally {
			await queryRunner.release();
		}
	}

	private async ensurePeriodReportSheetStudentRemedialGrade() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('period_report_sheet_student');
			if (!table) return;
			if (!table.findColumnByName('remedialGrade')) {
				await queryRunner.query(
					`ALTER TABLE "period_report_sheet_student" ADD COLUMN "remedialGrade" float`,
				);
				this.logger.log('Columna period_report_sheet_student.remedialGrade agregada.');
			}
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureReportCodeBanks() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const sheetTable = await queryRunner.getTable('period_report_sheet');
			if (sheetTable && !sheetTable.findColumnByName('personalCodes')) {
				await queryRunner.query(`ALTER TABLE "period_report_sheet" ADD COLUMN "personalCodes" text`);
				this.logger.log('Columna period_report_sheet.personalCodes agregada.');
			}

			const has = await queryRunner.getTable('report_code_bank');
			if (!has) {
				await queryRunner.query(`
					CREATE TABLE "report_code_bank" (
						"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
						"instituteId" integer,
						"year" integer NOT NULL,
						"type" varchar(20) NOT NULL,
						"areaId" integer,
						"educationGradeLevelId" integer,
						"status" varchar(20) NOT NULL DEFAULT ('OPEN'),
						"codes" text,
						"createdById" integer,
						"closedById" integer,
						"closedAt" datetime,
						"editableUntil" datetime,
						"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
						"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
					)
				`);
				await queryRunner.query(`CREATE INDEX "IDX_report_code_bank_scope" ON "report_code_bank" ("instituteId", "year", "type", "areaId", "educationGradeLevelId")`);
				this.logger.log('Tabla report_code_bank creada.');
			} else if (!has.findColumnByName('editableUntil')) {
				await queryRunner.query(`ALTER TABLE "report_code_bank" ADD COLUMN "editableUntil" datetime`);
				this.logger.log('Columna report_code_bank.editableUntil agregada.');
			}
		} finally {
			await queryRunner.release();
		}
	}

	/**
	 * `director` es el rector institucional (User.rol); en una asignación a curso
	 * el equivalente es `directorCurso` y no concede permisos globales.
	 */
	private async normalizeCourseDirectorRole() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('user_to_course');
			if (!table) return;
			await queryRunner.query(
				`UPDATE "user_to_course" SET "rol" = 'directorCurso' WHERE "rol" = 'director'`,
			);
		} finally {
			await queryRunner.release();
		}
	}

	/**
	 * Garantiza que las bases existentes (sin migraciones aplicadas) tengan las
	 * columnas de documento y que los usuarios históricos queden con documento
	 * igual a su código y tipo TI. Solo rellena valores ausentes: las correcciones
	 * posteriores que el administrador haga a otros roles se conservan.
	 */
	private async ensureUserDocumentColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('user');
			if (!table) return;

			const esPostgres = this.dataSource.options.type === 'postgres';
			const addIfNotExists = esPostgres
				? 'ADD COLUMN IF NOT EXISTS'
				: 'ADD COLUMN';

			if (!table.findColumnByName('document')) {
				await queryRunner.query(
					`ALTER TABLE "user" ${addIfNotExists} "document" varchar`,
				);
				this.logger.log('Columna user.document agregada.');
			}
			if (!table.findColumnByName('documentType')) {
				await queryRunner.query(
					`ALTER TABLE "user" ${addIfNotExists} "documentType" varchar NOT NULL DEFAULT '${DEFAULT_DOCUMENT_TYPE}'`,
				);
				this.logger.log('Columna user.documentType agregada.');
			}

			await queryRunner.query(
				`UPDATE "user" SET "document" = "code" WHERE "document" IS NULL OR "document" = ''`,
			);
			await queryRunner.query(
				`UPDATE "user" SET "documentType" = '${DEFAULT_DOCUMENT_TYPE}' WHERE "documentType" IS NULL OR "documentType" = ''`,
			);
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureInstituteColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('institute');
			if (!table) return;

			const driver = this.dataSource.options.type;
			if (!table.findColumnByName('academicConfig')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "institute" ADD COLUMN IF NOT EXISTS "academicConfig" text`
						: `ALTER TABLE "institute" ADD COLUMN "academicConfig" text`,
				);
				this.logger.log('Columna institute.academicConfig agregada.');
			}
			if (!table.findColumnByName('brandingConfig')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "institute" ADD COLUMN IF NOT EXISTS "brandingConfig" text`
						: `ALTER TABLE "institute" ADD COLUMN "brandingConfig" text`,
				);
				this.logger.log('Columna institute.brandingConfig agregada.');
			}

			const idColumna = driver === 'postgres'
				? 'SERIAL PRIMARY KEY'
				: 'INTEGER PRIMARY KEY AUTOINCREMENT';
			const fecha = driver === 'postgres' ? 'timestamptz' : 'datetime';
			const fechaDefault = driver === 'postgres'
				? 'now()'
				: "datetime('now')";
			await queryRunner.query(`
				CREATE TABLE IF NOT EXISTS "branding_audit" (
					"id" ${idColumna},
					"action" varchar NOT NULL,
					"actorId" INTEGER,
					"actorRole" varchar,
					"instituteId" INTEGER,
					"result" varchar,
					"detail" text,
					"createdAt" ${fecha} NOT NULL DEFAULT ${driver === 'postgres' ? fechaDefault : `(${fechaDefault})`}
				)
			`);
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureActivityColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('activities');
			if (!table) return;

			const driver = this.dataSource.options.type;
			if (!table.findColumnByName('activityType')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "activityType" character varying DEFAULT 'individual'`
						: `ALTER TABLE "activities" ADD COLUMN "activityType" varchar DEFAULT 'individual'`,
				);
				this.logger.log('Columna activities.activityType agregada.');
			}

			if (!table.findColumnByName('isClosed')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "isClosed" boolean DEFAULT false`
						: `ALTER TABLE "activities" ADD COLUMN "isClosed" boolean DEFAULT 0`,
				);
				this.logger.log('Columna activities.isClosed agregada.');
			}
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureGradeColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('grade');
			if (!table) return;

			const driver = this.dataSource.options.type;
			if (!table.findColumnByName('submissionStatus')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "grade" ADD COLUMN IF NOT EXISTS "submissionStatus" character varying`
						: `ALTER TABLE "grade" ADD COLUMN "submissionStatus" varchar`,
				);
				this.logger.log('Columna grade.submissionStatus agregada.');
			}

			if (!table.findColumnByName('evaluationStatus')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "grade" ADD COLUMN IF NOT EXISTS "evaluationStatus" character varying`
						: `ALTER TABLE "grade" ADD COLUMN "evaluationStatus" varchar`,
				);
				this.logger.log('Columna grade.evaluationStatus agregada.');
			}

			if (driver === 'postgres') {
				const gradeCol = table.findColumnByName('grade');
				if (gradeCol && !gradeCol.isNullable) {
					await queryRunner.query(
						`ALTER TABLE "grade" ALTER COLUMN "grade" DROP NOT NULL`,
					);
					await queryRunner.query(
						`ALTER TABLE "grade" ALTER COLUMN "grade" SET DEFAULT NULL`,
					);
				}
			}
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureSurveyTables() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_templates" (
					"id" SERIAL PRIMARY KEY,
					"name" varchar(255) NOT NULL,
					"slug" varchar(255) NOT NULL UNIQUE,
					"version" integer NOT NULL DEFAULT 1,
					"questionsConfig" jsonb NOT NULL,
					"active" boolean NOT NULL DEFAULT true,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now()
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_sessions" (
					"id" SERIAL PRIMARY KEY,
					"templateId" integer NOT NULL,
					"year" integer NOT NULL,
					"label" varchar(255) NOT NULL,
					"sessionDate" date,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_survey_sessions_template" FOREIGN KEY ("templateId") REFERENCES "survey_templates" ("id") ON DELETE CASCADE
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_responses" (
					"id" SERIAL PRIMARY KEY,
					"templateId" integer NOT NULL,
					"sessionId" integer,
					"code" varchar(10) NOT NULL,
					"answers" jsonb NOT NULL,
					"imageUrl" varchar(255),
					"respondent" varchar(100),
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_survey_responses_template" FOREIGN KEY ("templateId") REFERENCES "survey_templates" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_survey_responses_session" FOREIGN KEY ("sessionId") REFERENCES "survey_sessions" ("id") ON DELETE SET NULL
				);
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_templates" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"name" varchar NOT NULL,
					"slug" varchar NOT NULL,
					"version" integer NOT NULL DEFAULT (1),
					"questionsConfig" text NOT NULL,
					"active" boolean NOT NULL DEFAULT (1),
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "UQ_survey_templates_slug" UNIQUE ("slug")
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_sessions" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"templateId" integer NOT NULL,
					"year" integer NOT NULL,
					"label" varchar NOT NULL,
					"sessionDate" date,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_survey_sessions_template" FOREIGN KEY ("templateId") REFERENCES "survey_templates" ("id") ON DELETE CASCADE
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "survey_responses" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"templateId" integer NOT NULL,
					"sessionId" integer,
					"code" varchar(10) NOT NULL,
					"answers" text NOT NULL,
					"imageUrl" varchar,
					"respondent" varchar,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_survey_responses_template" FOREIGN KEY ("templateId") REFERENCES "survey_templates" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_survey_responses_session" FOREIGN KEY ("sessionId") REFERENCES "survey_sessions" ("id") ON DELETE SET NULL
				);
			`);
		}

		try {
			await this.ensureDefaultSurveyTemplates();
		} catch (e) {
			this.logger.warn('Error al verificar plantillas por defecto:', e);
		}
	}

	private async ensureSurveySessionColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('survey_sessions');
			if (!table) return;

			const driver = this.dataSource.options.type;
			if (!table.findColumnByName('sessionDate')) {
				await queryRunner.query(
					driver === 'postgres'
						? `ALTER TABLE "survey_sessions" ADD COLUMN IF NOT EXISTS "sessionDate" date`
						: `ALTER TABLE "survey_sessions" ADD COLUMN "sessionDate" date`,
				);
				this.logger.log('Columna survey_sessions.sessionDate agregada exitosamente.');
			}
		} catch (err: any) {
			if (!err.message?.includes('duplicate column')) {
				this.logger.warn('Error al verificar survey_sessions.sessionDate:', err.message);
			}
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureDefaultSurveyTemplates() {
		const parentTemplate = await this.templateRepository.findOne({
			where: { slug: 'parent-survey' },
		});
		if (!parentTemplate) {
			await this.templateRepository.save({
				name: 'Encuesta a Padres',
				slug: 'parent-survey',
				questionsConfig: {
					sections: [
						{
							id: 'seccion1',
							title: 'Preguntas 1 a 14',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 14,
						},
						{
							id: 'seccion2',
							title: 'Preguntas 15 a 18',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 4,
						},
					],
				},
			});
			this.logger.log('Plantilla parent-survey creada automáticamente.');
		}

		const studentTemplate = await this.templateRepository.findOne({
			where: { slug: 'student-survey' },
		});
		if (!studentTemplate) {
			await this.templateRepository.save({
				name: 'Encuesta a Estudiantes',
				slug: 'student-survey',
				questionsConfig: {
					sections: [
						{
							id: 'seccion1',
							title: 'Pregunta 1',
							type: 'yesno',
							options: ['Sí', 'No'],
							count: 1,
						},
						{
							id: 'seccion2',
							title: 'Preguntas 2 a 15',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 14,
						},
						{
							id: 'seccion3',
							title: 'Preguntas 16 a 19',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 4,
						},
						{
							id: 'seccion4',
							title: 'Pregunta 20 - Multiselect',
							type: 'multiselect',
							options: [
								'Tablero',
								'Películas y videos',
								'Láminas y otros materiales gráficos',
								'Computadores',
								'Diapositivas o acetatos',
								'Música',
								'Libros de texto',
								'Laboratorios',
								'Otros',
								'Programas educativos computarizados',
								'Mapas',
							],
						},
					],
				},
			});
			this.logger.log('Plantilla student-survey creada automáticamente.');
		}
	}

	private async ensureQuizScansTable() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "quiz_scans" (
					"id" SERIAL PRIMARY KEY,
					"quizId" integer NOT NULL,
					"userId" integer NOT NULL,
					"section" integer NOT NULL DEFAULT 1,
					"imageUrl" varchar(255) NOT NULL,
					"filename" varchar(255) NOT NULL,
					"instituteId" integer,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_quiz_scans_quiz" FOREIGN KEY ("quizId") REFERENCES "quizzes" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_quiz_scans_user" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_quiz_scans_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE
				);
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "quiz_scans" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"quizId" integer NOT NULL,
					"userId" integer NOT NULL,
					"section" integer NOT NULL DEFAULT 1,
					"imageUrl" varchar(255) NOT NULL,
					"filename" varchar(255) NOT NULL,
					"instituteId" integer,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_quiz_scans_quiz" FOREIGN KEY ("quizId") REFERENCES "quizzes" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_quiz_scans_user" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_quiz_scans_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE
				);
			`);
		}
	}

	private async ensureAttendanceTables() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "attendance_sessions" (
					"id" SERIAL PRIMARY KEY,
					"scope" varchar(20) NOT NULL DEFAULT 'general',
					"date" varchar(10) NOT NULL,
					"closingTime" varchar(10),
					"startTime" varchar(10),
					"year" integer NOT NULL,
					"courseId" integer,
					"lessonId" integer,
					"instituteId" integer,
					"authorId" integer,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_att_session_course" FOREIGN KEY ("courseId") REFERENCES "course" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_lesson" FOREIGN KEY ("lessonId") REFERENCES "lesson" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_author" FOREIGN KEY ("authorId") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "attendance_records" (
					"id" SERIAL PRIMARY KEY,
					"sessionId" integer,
					"studentId" integer,
					"status" varchar(20) NOT NULL DEFAULT 'absent',
					"eventTime" varchar(10),
					"scannedByMarker" boolean NOT NULL DEFAULT false,
					"note" text,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_att_record_session" FOREIGN KEY ("sessionId") REFERENCES "attendance_sessions" ("id") ON DELETE CASCADE,
					CONSTRAINT "UQ_att_record_session_student" UNIQUE ("sessionId", "studentId"),
					CONSTRAINT "FK_att_record_student" FOREIGN KEY ("studentId") REFERENCES "user" ("id") ON DELETE CASCADE
				);
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "attendance_sessions" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"scope" varchar(20) NOT NULL DEFAULT 'general',
					"date" varchar(10) NOT NULL,
					"closingTime" varchar(10),
					"startTime" varchar(10),
					"year" integer NOT NULL,
					"courseId" integer,
					"lessonId" integer,
					"instituteId" integer,
					"authorId" integer,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_att_session_course" FOREIGN KEY ("courseId") REFERENCES "course" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_lesson" FOREIGN KEY ("lessonId") REFERENCES "lesson" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_att_session_author" FOREIGN KEY ("authorId") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "attendance_records" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"sessionId" integer,
					"studentId" integer,
					"status" varchar(20) NOT NULL DEFAULT 'absent',
					"eventTime" varchar(10),
					"scannedByMarker" boolean NOT NULL DEFAULT (0),
					"note" text,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_att_record_session" FOREIGN KEY ("sessionId") REFERENCES "attendance_sessions" ("id") ON DELETE CASCADE,
					CONSTRAINT "UQ_att_record_session_student" UNIQUE ("sessionId", "studentId"),
					CONSTRAINT "FK_att_record_student" FOREIGN KEY ("studentId") REFERENCES "user" ("id") ON DELETE CASCADE
				);
			`);
		}
	}

	private async ensureAttendanceSessionColumns() {
		const queryRunner = this.dataSource.createQueryRunner();
		await queryRunner.connect();
		try {
			const table = await queryRunner.getTable('attendance_sessions');
			if (!table || table.findColumnByName('startTime')) return;
			await queryRunner.query(
				`ALTER TABLE "attendance_sessions" ADD COLUMN "startTime" varchar(10)`,
			);
			this.logger.log('Columna attendance_sessions.startTime agregada.');
		} finally {
			await queryRunner.release();
		}
	}

	private async ensureLessonPlanTables() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "lesson_plan_templates" (
					"id" SERIAL PRIMARY KEY,
					"title" varchar(255) NOT NULL DEFAULT 'Formato General de Planeación',
					"version" integer NOT NULL,
					"year" integer NOT NULL,
					"isActive" boolean NOT NULL DEFAULT true,
					"schema" jsonb NOT NULL,
					"instituteId" integer,
					"createdById" integer,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_lp_template_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_template_createdBy" FOREIGN KEY ("createdById") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "lesson_plans" (
					"id" SERIAL PRIMARY KEY,
					"lessonId" integer NOT NULL UNIQUE,
					"templateId" integer NOT NULL,
					"data" jsonb NOT NULL,
					"schemaSnapshot" jsonb,
					"teacherId" integer,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
					CONSTRAINT "FK_lp_lesson" FOREIGN KEY ("lessonId") REFERENCES "lesson" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_template" FOREIGN KEY ("templateId") REFERENCES "lesson_plan_templates" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_teacher" FOREIGN KEY ("teacherId") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "lesson_plan_templates" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"title" varchar NOT NULL DEFAULT 'Formato General de Planeación',
					"version" integer NOT NULL,
					"year" integer NOT NULL,
					"isActive" boolean NOT NULL DEFAULT (1),
					"schema" text NOT NULL,
					"instituteId" integer,
					"createdById" integer,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_lp_template_institute" FOREIGN KEY ("instituteId") REFERENCES "institute" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_template_createdBy" FOREIGN KEY ("createdById") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "lesson_plans" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"lessonId" integer NOT NULL UNIQUE,
					"templateId" integer NOT NULL,
					"data" text NOT NULL,
					"schemaSnapshot" text,
					"teacherId" integer,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					CONSTRAINT "FK_lp_lesson" FOREIGN KEY ("lessonId") REFERENCES "lesson" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_template" FOREIGN KEY ("templateId") REFERENCES "lesson_plan_templates" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_lp_teacher" FOREIGN KEY ("teacherId") REFERENCES "user" ("id") ON DELETE SET NULL
				);
			`);
		}
	}

	private async ensureInstituteSubscriptionsTable() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "institute_subscriptions" (
					"id" SERIAL PRIMARY KEY,
					"instituteId" integer NOT NULL UNIQUE,
					"planCode" varchar(50) NOT NULL DEFAULT 'FREE_TRIAL',
					"status" varchar(30) NOT NULL DEFAULT 'trial',
					"billingProvider" varchar(30) NOT NULL DEFAULT 'none',
					"playStorePurchaseToken" varchar(255),
					"ownerEmail" varchar(255),
					"currentPeriodStart" TIMESTAMP,
					"currentPeriodEnd" TIMESTAMP,
					"graceUntil" TIMESTAMP,
					"extraStorageBytes" bigint NOT NULL DEFAULT 0,
					"maxTeachersOverride" integer,
					"maxStorageBytesOverride" bigint,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now()
				);
			`);
			await this.dataSource.query(`
				CREATE INDEX IF NOT EXISTS "IDX_institute_subscriptions_ownerEmail"
				ON "institute_subscriptions" ("ownerEmail");
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "institute_subscriptions" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"instituteId" integer NOT NULL UNIQUE,
					"planCode" varchar(50) NOT NULL DEFAULT 'FREE_TRIAL',
					"status" varchar(30) NOT NULL DEFAULT 'trial',
					"billingProvider" varchar(30) NOT NULL DEFAULT 'none',
					"playStorePurchaseToken" varchar(255),
					"ownerEmail" varchar(255),
					"currentPeriodStart" datetime,
					"currentPeriodEnd" datetime,
					"graceUntil" datetime,
					"extraStorageBytes" bigint NOT NULL DEFAULT (0),
					"maxTeachersOverride" integer,
					"maxStorageBytesOverride" bigint,
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
				);
			`);
			await this.dataSource.query(`
				CREATE INDEX IF NOT EXISTS "IDX_institute_subscriptions_ownerEmail"
				ON "institute_subscriptions" ("ownerEmail");
			`);
		}
	}

	private async ensureUserGuardianTable() {
		const isPostgres = this.dataSource.options.type === 'postgres';
		if (isPostgres) {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "user_guardian" (
					"id" SERIAL PRIMARY KEY,
					"guardianId" integer,
					"studentId" integer,
					"relationship" varchar(60) NOT NULL DEFAULT 'Acudiente',
					"active" boolean NOT NULL DEFAULT true,
					"createdAt" TIMESTAMP NOT NULL DEFAULT now(),
					"updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
					"syncUuid" varchar(36),
					"originDeviceId" varchar(64),
					"deletedAt" TIMESTAMP,
					CONSTRAINT "FK_user_guardian_guardian" FOREIGN KEY ("guardianId") REFERENCES "user" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_user_guardian_student" FOREIGN KEY ("studentId") REFERENCES "user" ("id") ON DELETE CASCADE
				);
			`);
		} else {
			await this.dataSource.query(`
				CREATE TABLE IF NOT EXISTS "user_guardian" (
					"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
					"guardianId" integer,
					"studentId" integer,
					"relationship" varchar(60) NOT NULL DEFAULT 'Acudiente',
					"active" boolean NOT NULL DEFAULT (1),
					"createdAt" datetime NOT NULL DEFAULT (datetime('now')),
					"updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
					"syncUuid" varchar(36),
					"originDeviceId" varchar(64),
					"deletedAt" datetime,
					CONSTRAINT "FK_user_guardian_guardian" FOREIGN KEY ("guardianId") REFERENCES "user" ("id") ON DELETE CASCADE,
					CONSTRAINT "FK_user_guardian_student" FOREIGN KEY ("studentId") REFERENCES "user" ("id") ON DELETE CASCADE
				);
			`);
		}
	}

	private async seedInitialData() {
		const adminUser = this.userRepository.create({
			name: 'Administrador',
			lastName: 'Pandora',
			email: 'admin@pandora.local',
			code: 1,
			document: 'ADM001',
			documentType: DEFAULT_DOCUMENT_TYPE,
			password: 'admin',
			rol: Role.Admin,
			exist: true,
		});
		await this.userRepository.save(adminUser);

		const institute = this.instituteRepository.create({
			name: 'Institución Educativa Pandora',
			owner: adminUser,
			exist: true,
		});
		await this.instituteRepository.save(institute);

		adminUser.institute = institute;
		await this.userRepository.save(adminUser);

		const parentTemplate = await this.templateRepository.findOne({
			where: { slug: 'parent-survey' },
		});
		if (!parentTemplate) {
			await this.templateRepository.save({
				name: 'Encuesta a Padres',
				slug: 'parent-survey',
				questionsConfig: {
					sections: [
						{
							id: 'seccion1',
							title: 'Preguntas 1 a 14',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 14,
						},
						{
							id: 'seccion2',
							title: 'Preguntas 15 a 18',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 4,
						},
					],
				},
			});
		}

		const studentTemplate = await this.templateRepository.findOne({
			where: { slug: 'student-survey' },
		});
		if (!studentTemplate) {
			await this.templateRepository.save({
				name: 'Encuesta a Estudiantes',
				slug: 'student-survey',
				questionsConfig: {
					sections: [
						{
							id: 'seccion1',
							title: 'Pregunta 1',
							type: 'yesno',
							options: ['Sí', 'No'],
							count: 1,
						},
						{
							id: 'seccion2',
							title: 'Preguntas 2 a 15',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 14,
						},
						{
							id: 'seccion3',
							title: 'Preguntas 16 a 19',
							type: 'likert',
							options: ['Nunca', 'Algunas veces', 'Casi siempre', 'Siempre'],
							count: 4,
						},
						{
							id: 'seccion4',
							title: 'Pregunta 20 - Multiselect',
							type: 'multiselect',
							options: [
								'Tablero',
								'Películas y videos',
								'Láminas y otros materiales gráficos',
								'Computadores',
								'Diapositivas o acetatos',
								'Música',
								'Libros de texto',
								'Laboratorios',
								'Otros',
								'Programas educativos computarizados',
								'Mapas',
							],
						},
					],
				},
			});
		}

		this.logger.log(
			'Inicialización completada exitosamente. Usuario administrador inicial: admin@pandora.local',
		);
	}
}

