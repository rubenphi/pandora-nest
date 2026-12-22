import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { join, isAbsolute } from 'path';
import { existsSync, mkdirSync, statSync } from 'fs';

import { CoursesModule } from './modules/courses/courses.module';
import { GroupsModule } from './modules/groups/groups.module';
import { LessonsModule } from './modules/lessons/lessons.module';
import { QuestionsModule } from './modules/questions/questions.module';
import { FilesModule } from './modules/files/files.module';
import { OptionsModule } from './modules/options/options.module';
import { AnswersModule } from './modules/answers/answers.module';
import { AreasModule } from './modules/areas/areas.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Configuration } from './config/config.keys';
import { UsersModule } from './modules/users/users.module';
import { PeriodsModule } from './modules/periods/periods.module';
import { AuthModule } from './modules/auth/auth.module';
import { InstitutesModule } from './modules/institutes/institutes.module';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { GradesModule } from './modules/grades/grades.module';
import { QuizzesModule } from './modules/quizzes/quizzes.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { CriteriaModule } from './modules/criteria/criteria.module';
import { MaterialsModule } from './modules/materials/materials.module';
import { LessonItemsModule } from './modules/lesson-items/lesson-items.module';
import { StudentCriterionScoresModule } from './modules/student-criterion-scores/student-criterion-scores.module';
import { ReinforcementModule } from './modules/reinforcement/reinforcement.module';
import { PollsModule } from './modules/polls/polls.module';
import { SurveysModule } from './modules/surveys/surveys.module';
import { ActivityEvidencesModule } from './modules/activity-evidences/activity-evidences.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { ObservationsModule } from './modules/observations/observations.module';
import { LessonPlansModule } from './modules/lesson-plans/lesson-plans.module';
import { PeriodReportsModule } from './modules/period-reports/period-reports.module';
import { SedesModule } from './modules/sedes/sedes.module';
import { EducationLevelsModule } from './modules/education-levels/education-levels.module';
import { ElectionsModule } from './modules/elections/elections.module';
import { SyncModule } from './modules/sync/sync.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { AiModule } from './modules/ai/ai.module';
import { entities } from './database/entities';
import { getDataDir, isValidSqlite } from './common/utils/paths.util';
import { AppInitializerService } from './database/app-initializer.service';
import { User } from './modules/users/user.entity';
import { Institute } from './modules/institutes/institute.entity';
import { SurveyTemplate } from './modules/surveys/survey-template.entity';
import { createNodeSqliteShim } from './database/node-sqlite.shim';
import { AddInstituteNameOrder1796400000000 } from './database/migrations/1796400000000-AddInstituteNameOrder';
import { AddEducationLevelsAndCourseGrade1796500000000 } from './database/migrations/1796500000000-AddEducationLevelsAndCourseGrade';
import { AddElectionsTables1796600000000 } from './database/migrations/1796600000000-AddElectionsTables';
import { AddCandidatePartyColumns1796700000000 } from './database/migrations/1796700000000-AddCandidatePartyColumns';
import { AddSyncMetadataColumns1796800000000 } from './database/migrations/1796800000000-AddSyncMetadataColumns';
import { EnsureSyncInfraTables1796800000001 } from './database/migrations/1796800000001-EnsureSyncInfraTables';
import { AddInstituteIdToSyncFileManifest1796800000002 } from './database/migrations/1796800000002-AddInstituteIdToSyncFileManifest';
import { AddSurveyVisibilityAndOwnership1796900000000 } from './database/migrations/1796900000000-AddSurveyVisibilityAndOwnership';
import { AddPromoCodesAndPaymentTransactions1797000000000 } from './database/migrations/1797000000000-AddPromoCodesAndPaymentTransactions';
import { AddAiCreditsToSubscriptions1797100000000 } from './database/migrations/1797100000000-AddAiCreditsToSubscriptions';
import { AddPerformanceIndexes1797200000000 } from './database/migrations/1797200000000-AddPerformanceIndexes';

@Module({
	imports: [
		ConfigModule.forRoot({
			isGlobal: true,
			envFilePath: '.env',
		}),
		TypeOrmModule.forRootAsync({
			imports: [ConfigModule],
			inject: [ConfigService],
			useFactory: (configService: ConfigService) => {
				const dbType = (configService.get<string>('DB_TYPE') || process.env.DB_TYPE || 'sqlite').toLowerCase();

				if (dbType === 'sqlite') {
					const baseDataDir = configService.get<string>('APP_DATA_DIR') || configService.get<string>('DATA_DIR') || getDataDir();
					let dbPath = configService.get<string>('DB_DATABASE') || join(baseDataDir, 'pandora.sqlite');
					if (!isAbsolute(dbPath)) {
						dbPath = join(process.cwd(), dbPath);
					}
					if (!isValidSqlite(dbPath)) {
						dbPath = join(baseDataDir, 'pandora.sqlite');
					}
					const dbExists = isValidSqlite(dbPath);
					const synchronize = configService.get<string>('DB_SYNCHRONIZE') === 'true' || !dbExists;

					let driver: any = undefined;
					try {
						driver = require('sqlite3');
					} catch (_) {
						driver = createNodeSqliteShim();
					}

					return {
						type: 'sqlite',
						database: dbPath,
						driver,
						synchronize,
						dropSchema: false,
						entities,
						migrations: [
							AddInstituteNameOrder1796400000000,
							AddEducationLevelsAndCourseGrade1796500000000,
							AddElectionsTables1796600000000,
							AddCandidatePartyColumns1796700000000,
							AddSyncMetadataColumns1796800000000,
							EnsureSyncInfraTables1796800000001,
							AddInstituteIdToSyncFileManifest1796800000002,
							AddSurveyVisibilityAndOwnership1796900000000,
							AddPromoCodesAndPaymentTransactions1797000000000,
							AddAiCreditsToSubscriptions1797100000000,
							AddPerformanceIndexes1797200000000,
						],
						migrationsRun: true,
					};
				}

				const databaseUrl = configService.get<string>('DATABASE_URL') || process.env.DATABASE_URL;
				const useSsl =
					(configService.get<string>('DB_SSL') || process.env.DB_SSL || '').toLowerCase() === 'true' ||
					Boolean(databaseUrl && databaseUrl.includes('sslmode=require'));

				return {
					type: 'postgres',
					...(databaseUrl
						? { url: databaseUrl }
						: {
								host: configService.get<string>('DB_HOST'),
								database: configService.get<string>('DB_NAME'),
								username: configService.get<string>('DB_USER'),
								password: configService.get<string>('DB_PASSWORD'),
								port: parseInt(configService.get<string>('DB_PORT'), 10) || 5432,
						  }),
					...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
					extra: {
						max: 10,
						idleTimeoutMillis: 30000,
						connectionTimeoutMillis: 10000,
					},
					synchronize:
						(configService.get<string>('DB_SYNCHRONIZE') || process.env.DB_SYNCHRONIZE || 'false').toLowerCase() === 'true',
					dropSchema: false,
					entities,
					migrations: [
						AddInstituteNameOrder1796400000000,
						AddEducationLevelsAndCourseGrade1796500000000,
						AddElectionsTables1796600000000,
						AddCandidatePartyColumns1796700000000,
						AddSyncMetadataColumns1796800000000,
						EnsureSyncInfraTables1796800000001,
						AddInstituteIdToSyncFileManifest1796800000002,
						AddSurveyVisibilityAndOwnership1796900000000,
						AddPromoCodesAndPaymentTransactions1797000000000,
						AddAiCreditsToSubscriptions1797100000000,
						AddPerformanceIndexes1797200000000,
					],
					migrationsRun: true,
					retryAttempts: 3,
					retryDelay: 2000,
				};
			},
		}),
		CoursesModule,
		GroupsModule,
		LessonsModule,
		QuestionsModule,
		FilesModule,
		OptionsModule,
		AnswersModule,
		AreasModule,
		UsersModule,
		PeriodsModule,
		AuthModule,
		InstitutesModule,
		InvitationsModule,
		GradesModule,
		QuizzesModule,
		ActivitiesModule,
		CriteriaModule,
		MaterialsModule,
		LessonItemsModule,
		StudentCriterionScoresModule,
		ReinforcementModule,
		PollsModule,
		SurveysModule,
		ActivityEvidencesModule,
		AttendanceModule,
		ObservationsModule,
		LessonPlansModule,
		PeriodReportsModule,
		SedesModule,
		EducationLevelsModule,
		ElectionsModule,
		SyncModule,
		SubscriptionsModule,
		AiModule,
		TypeOrmModule.forFeature([User, Institute, SurveyTemplate]),
	],
	providers: [AppInitializerService],
})
export class AppModule {
	static port: number | string;
	constructor(private readonly _configService: ConfigService) {
		AppModule.port = this._configService.get(Configuration.PORT) || process.env.PORT || 3000;
	}
}
