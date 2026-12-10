import {
	BadRequestException,
	Injectable,
	Logger,
	NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from 'fs';
import { basename, dirname, join, normalize, relative } from 'path';
import { DataSource, EntityManager, EntityMetadata, IsNull, Repository, SelectQueryBuilder } from 'typeorm';
import { NetworkDiscoveryService } from '../../common/services/network-discovery.service';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { getLocalDeviceId } from '../../common/utils/device-id.util';
import { getInstituteUploadsDir, getUploadsDir } from '../../common/utils/paths.util';
import { SyncFileManifest } from './entities/sync-file-manifest.entity';
import { SyncOutbox } from './entities/sync-outbox.entity';
import { SyncState } from './entities/sync-state.entity';
import { SYNC_ENTITY_ORDER, SYNC_SCHEMA_VERSION } from './sync.constants';
import { runInsideSyncApply } from './sync.context';

export interface SyncFkRef {
	targetEntity: string;
	syncUuid: string;
}

export interface SyncItemPayload {
	entityName: string;
	syncUuid: string;
	operation?: 'INSERT' | 'UPDATE' | 'DELETE';
	data: Record<string, any>;
	fkRefs?: Record<string, SyncFkRef>;
}

export interface SyncPushDto {
	deviceId: string;
	items: SyncItemPayload[];
}

@Injectable()
export class SyncService {
	private readonly logger = new Logger(SyncService.name);

	constructor(
		@InjectDataSource() private readonly dataSource: DataSource,
		@InjectRepository(SyncOutbox)
		private readonly outboxRepo: Repository<SyncOutbox>,
		@InjectRepository(SyncState)
		private readonly stateRepo: Repository<SyncState>,
		@InjectRepository(SyncFileManifest)
		private readonly fileManifestRepo: Repository<SyncFileManifest>,
		private readonly networkDiscovery: NetworkDiscoveryService,
		private readonly cloudStorage: CloudStorageService,
	) {}

	public async getInfo() {
		const pendingOutboxCount = await this.outboxRepo.count({
			where: { syncedAt: IsNull() },
		});
		const instituteRow = await this.dataSource
			.query('SELECT id FROM institute LIMIT 1')
			.catch(() => []);
		const instituteId = instituteRow?.[0]?.id ?? null;
		this.networkDiscovery.setInstituteId(instituteId);

		return {
			deviceId: getLocalDeviceId(),
			nodeRole: this.networkDiscovery.getNodeRole(),
			instituteId,
			schemaVersion: SYNC_SCHEMA_VERSION,
			timestamp: new Date().toISOString(),
			pendingOutboxCount,
		};
	}

	public async getStatus(instituteId?: number) {
		await this.indexLocalUploads(instituteId);
		const pendingOutboxCount = await this.outboxRepo.count({
			where: { syncedAt: IsNull() },
		});
		const fileWhere: any = { uploadedToTarget: false };
		if (instituteId) {
			fileWhere.instituteId = instituteId;
		}
		const pendingFilesCount = await this.fileManifestRepo.count({
			where: fileWhere,
		});
		const states = await this.stateRepo.find({
			order: { updatedAt: 'DESC' },
		});

		return {
			deviceId: getLocalDeviceId(),
			instituteId: instituteId ?? null,
			nodeRole: this.networkDiscovery.getNodeRole(),
			mdnsActive: this.networkDiscovery.isMdnsActive(),
			pendingOutboxCount,
			pendingFilesCount,
			states,
		};
	}

	/**
	 * Recibe un lote de cambios remotos y los aplica transaccionalmente respetando dependencias
	 * y aislamiento estricto por instituteId.
	 */
	public async applyRemoteBatch(dto: SyncPushDto, instituteId?: number) {
		const items = Array.isArray(dto?.items) ? dto.items : [];
		if (items.length === 0) {
			return { applied: 0, skipped: 0, conflicts: 0, serverTime: new Date().toISOString() };
		}

		const orderMap = new Map<string, number>();
		SYNC_ENTITY_ORDER.forEach((name, idx) => orderMap.set(name, idx));

		const sorted = [...items].sort((a, b) => {
			const oa = orderMap.get(a.entityName) ?? 9999;
			const ob = orderMap.get(b.entityName) ?? 9999;
			return oa - ob;
		});

		let applied = 0;
		let skipped = 0;
		let conflicts = 0;

		const entityCache = new Map<string, any>();

		await runInsideSyncApply(async () => {
			await this.prefetchBatchEntities(this.dataSource.manager, sorted, entityCache);

			let idx = 0;
			while (idx < sorted.length) {
				const entityName = sorted[idx].entityName;
				const groupItems: SyncItemPayload[] = [];
				while (idx < sorted.length && sorted[idx].entityName === entityName) {
					groupItems.push(sorted[idx]);
					idx++;
				}

				const meta = this.getEntityMetadataByName(entityName);
				if (!meta) {
					skipped += groupItems.length;
					continue;
				}
				const repo = this.dataSource.manager.getRepository(meta.target);
				const pendingSaveMap = new Map<string, { entity: any; syncUuid: string }>();

				for (const item of groupItems) {
					try {
						const prep = await this.prepareSingleItem(
							this.dataSource.manager,
							meta,
							item,
							instituteId,
							entityCache,
						);
						if (prep === 'conflict') {
							conflicts++;
						} else if (prep === 'skipped') {
							skipped++;
						} else {
							pendingSaveMap.set(prep.syncUuid, prep);
						}
					} catch (err: any) {
						this.logger.warn(
							`[SyncService] Omitiendo item ${item?.entityName} (${item?.syncUuid}): ${err?.message || err}`,
						);
						skipped++;
					}
				}

				const toSave = Array.from(pendingSaveMap.values());
				if (toSave.length === 0) continue;

				try {
					const saved = await repo.save(
						toSave.map((x) => x.entity),
						{ chunk: 100 },
					);
					for (let k = 0; k < toSave.length; k++) {
						const savedRow = saved[k] || toSave[k].entity;
						entityCache.set(`${entityName}:${toSave[k].syncUuid}`, savedRow);
					}
					applied += toSave.length;
				} catch (_bulkErr) {
					for (const entry of toSave) {
						try {
							const savedRow = await repo.save(entry.entity);
							entityCache.set(`${entityName}:${entry.syncUuid}`, savedRow);
							applied++;
						} catch (err: any) {
							this.logger.warn(
								`[SyncService] Error aplicando ${entityName} (${entry.syncUuid}): ${err?.message || err}`,
							);
							skipped++;
						}
					}
				}
			}
		}, dto.deviceId);

		return {
			applied,
			skipped,
			conflicts,
			serverTime: new Date().toISOString(),
		};
	}

	private getEntityMetadataByName(entityName: string): EntityMetadata | undefined {
		return this.dataSource.entityMetadatas.find((m) => m.name === entityName);
	}

	private async prefetchBatchEntities(
		manager: EntityManager,
		items: SyncItemPayload[],
		cache: Map<string, any>,
	): Promise<void> {
		const uuidsByEntity = new Map<string, Set<string>>();
		const addUuid = (entityName: string, syncUuid?: string) => {
			if (!entityName || !syncUuid) return;
			let set = uuidsByEntity.get(entityName);
			if (!set) {
				set = new Set<string>();
				uuidsByEntity.set(entityName, set);
			}
			set.add(syncUuid);
		};

		for (const item of items) {
			const syncUuid = item.syncUuid || item.data?.syncUuid;
			addUuid(item.entityName, syncUuid);
			if (item.fkRefs) {
				for (const ref of Object.values(item.fkRefs)) {
					if (ref?.targetEntity && ref?.syncUuid) {
						addUuid(ref.targetEntity, ref.syncUuid);
					}
				}
			}
		}

		for (const [entityName, uuidSet] of uuidsByEntity.entries()) {
			const meta = this.getEntityMetadataByName(entityName);
			if (!meta) continue;
			if (!meta.columns.some((c) => c.propertyName === 'syncUuid')) continue;

			const allUuids = Array.from(uuidSet);
			const repo = manager.getRepository(meta.target);
			for (let i = 0; i < allUuids.length; i += 400) {
				const chunk = allUuids.slice(i, i + 400);
				const rows = await repo
					.createQueryBuilder('e')
					.withDeleted()
					.where('e.syncUuid IN (:...uuids)', { uuids: chunk })
					.getMany()
					.catch(() => []);
				for (const row of rows as any[]) {
					if (row?.syncUuid) {
						cache.set(`${entityName}:${row.syncUuid}`, row);
					}
				}
			}
		}
	}

	private async prepareSingleItem(
		manager: EntityManager,
		meta: EntityMetadata,
		item: SyncItemPayload,
		instituteId?: number,
		cache?: Map<string, any>,
	): Promise<'skipped' | 'conflict' | { entity: any; syncUuid: string }> {
		const repo = manager.getRepository(meta.target);
		const data = item.data || {};
		const syncUuid = item.syncUuid || data.syncUuid;
		if (!syncUuid) return 'skipped';

		// Aislamiento estricto por instituteId: impedir que un nodo escriba datos de otra institución
		if (instituteId) {
			if (meta.name === 'Institute') {
				const cachedInst = cache?.get(`Institute:${syncUuid}`);
				const targetInst =
					cachedInst ||
					(await repo
						.createQueryBuilder('i')
						.withDeleted()
						.where('i.syncUuid = :syncUuid', { syncUuid })
						.getOne());
				if (targetInst && Number((targetInst as any).id) !== Number(instituteId)) {
					return 'skipped';
				}
			}
			if (data.instituteId && Number(data.instituteId) !== Number(instituteId)) {
				return 'skipped';
			}
		}

		let existing = cache?.get(`${meta.name}:${syncUuid}`) || null;
		if (!existing && !cache) {
			existing = await repo
				.createQueryBuilder('e')
				.withDeleted()
				.where('e.syncUuid = :syncUuid', { syncUuid })
				.getOne();
		}

		// Si es la propia institución, emparejar por instituteId aunque difiera el syncUuid inicial
		if (!existing && meta.name === 'Institute' && instituteId) {
			existing = await repo
				.createQueryBuilder('e')
				.withDeleted()
				.where('e.id = :instId', { instId: instituteId })
				.getOne()
				.catch(() => null);
		}

		// Deduplicación de identidad en User (por code / document dentro del mismo instituto)
		if (!existing && meta.name === 'User') {
			if (data.code) {
				const qb = repo.createQueryBuilder('u').withDeleted().where('u.code = :code', { code: data.code });
				if (instituteId) {
					qb.innerJoin('u.institute', 'inst').andWhere('inst.id = :instId', { instId: instituteId });
				}
				existing = await qb.getOne();
			}
			if (!existing && data.document) {
				const qb = repo.createQueryBuilder('u').withDeleted().where('u.document = :document', { document: data.document });
				if (instituteId) {
					qb.innerJoin('u.institute', 'inst').andWhere('inst.id = :instId', { instId: instituteId });
				}
				existing = await qb.getOne();
			}
		}

		// Deduplicación genérica por columnas únicas (ej. EducationLevel.code, GovernanceRoleCatalog.code, SurveyTemplate.code)
		if (!existing) {
			const uniqueColNames = new Set<string>();
			for (const uniq of meta.uniques || []) {
				if (uniq.columns.length === 1) {
					uniqueColNames.add(uniq.columns[0].propertyName);
				}
			}
			for (const idx of meta.indices || []) {
				if (idx.isUnique && idx.columns.length === 1) {
					uniqueColNames.add(idx.columns[0].propertyName);
				}
			}
			const hasInstCol = meta.columns.some((c) => c.propertyName === 'instituteId');
			for (const colProp of uniqueColNames) {
				if (colProp === 'id' || colProp === 'syncUuid') continue;
				const val = data[colProp];
				if (val === undefined || val === null || val === '') continue;
				const qb = repo
					.createQueryBuilder('e')
					.withDeleted()
					.where(`e.${colProp} = :val`, { val });
				if (instituteId && hasInstCol) {
					qb.andWhere('e.instituteId = :instId', { instId: instituteId });
				}
				existing = await qb.getOne().catch(() => null);
				if (existing) break;
			}
		}

		// Deduplicación por clave natural en entidades con unicidad lógica
		if (!existing && item.fkRefs) {
			if (meta.name === 'PeriodReportSheet' && item.fkRefs.course?.syncUuid && item.fkRefs.period?.syncUuid && data.year) {
				const course = await this.findBySyncUuid(manager, 'Course', item.fkRefs.course.syncUuid);
				const period = await this.findBySyncUuid(manager, 'Period', item.fkRefs.period.syncUuid);
				if (course && period) {
					existing = await repo
						.createQueryBuilder('s')
						.withDeleted()
						.where('s.courseId = :cid AND s.periodId = :pid AND s.year = :yr', {
							cid: (course as any).id,
							pid: (period as any).id,
							yr: Number(data.year),
						})
						.getOne()
						.catch(() => null);
				}
			} else if (meta.name === 'PeriodReportSheetStudent' && item.fkRefs.sheet?.syncUuid && item.fkRefs.student?.syncUuid) {
				const sheet = await this.findBySyncUuid(manager, 'PeriodReportSheet', item.fkRefs.sheet.syncUuid);
				const student = await this.findBySyncUuid(manager, 'User', item.fkRefs.student.syncUuid);
				if (sheet && student) {
					existing = await repo
						.createQueryBuilder('ss')
						.withDeleted()
						.where('ss.sheetId = :sid AND ss.studentId = :uid', {
							sid: (sheet as any).id,
							uid: (student as any).id,
						})
						.getOne()
						.catch(() => null);
				}
			} else if (meta.name === 'AttendanceRecord' && item.fkRefs.session?.syncUuid && item.fkRefs.student?.syncUuid) {
				const session = await this.findBySyncUuid(manager, 'AttendanceSession', item.fkRefs.session.syncUuid);
				const student = await this.findBySyncUuid(manager, 'User', item.fkRefs.student.syncUuid);
				if (session && student) {
					existing = await repo
						.createQueryBuilder('ar')
						.withDeleted()
						.where('ar.sessionId = :sid AND ar.studentId = :uid', {
							sid: (session as any).id,
							uid: (student as any).id,
						})
						.getOne()
						.catch(() => null);
				}
			} else if (meta.name === 'StudentCriterionScore' && item.fkRefs.student?.syncUuid && item.fkRefs.criterion?.syncUuid) {
				const student = await this.findBySyncUuid(manager, 'User', item.fkRefs.student.syncUuid);
				const criterion = await this.findBySyncUuid(manager, 'Criterion', item.fkRefs.criterion.syncUuid);
				if (student && criterion) {
					existing = await repo
						.createQueryBuilder('sc')
						.withDeleted()
						.where('sc.studentId = :uid AND sc.criterionId = :cid', {
							uid: (student as any).id,
							cid: (criterion as any).id,
						})
						.getOne()
						.catch(() => null);
				}
			} else if (meta.name === 'UserToCourse' && item.fkRefs.user?.syncUuid && item.fkRefs.course?.syncUuid) {
				const u = await this.findBySyncUuid(manager, 'User', item.fkRefs.user.syncUuid);
				const c = await this.findBySyncUuid(manager, 'Course', item.fkRefs.course.syncUuid);
				if (u && c) {
					existing = await repo
						.createQueryBuilder('utc')
						.withDeleted()
						.where('utc.userId = :uid AND utc.courseId = :cid', {
							uid: (u as any).id,
							cid: (c as any).id,
						})
						.getOne()
						.catch(() => null);
				}
			} else if (meta.name === 'UserToGroup' && item.fkRefs.user?.syncUuid && item.fkRefs.group?.syncUuid) {
				const u = await this.findBySyncUuid(manager, 'User', item.fkRefs.user.syncUuid);
				const g = await this.findBySyncUuid(manager, 'Group', item.fkRefs.group.syncUuid);
				if (u && g) {
					existing = await repo
						.createQueryBuilder('utg')
						.withDeleted()
						.where('utg.userId = :uid AND utg.groupId = :gid', {
							uid: (u as any).id,
							gid: (g as any).id,
						})
						.getOne()
						.catch(() => null);
				}
			}
		}

		// Validación estricta de unicidad de voto en ElectionBallot
		if (!existing && meta.name === 'ElectionBallot' && item.fkRefs) {
			const electionRef = item.fkRefs.election?.syncUuid;
			const voterRef = item.fkRefs.voter?.syncUuid || item.fkRefs.student?.syncUuid;
			if (electionRef && voterRef) {
				const election = await this.findBySyncUuid(manager, 'Election', electionRef);
				const voter = await this.findBySyncUuid(manager, 'User', voterRef);
				if (election && voter) {
					const dupVote = await repo
						.createQueryBuilder('b')
						.where('b.electionId = :eid AND b.studentId = :vid', {
							eid: (election as any).id,
							vid: (voter as any).id,
						})
						.getOne()
						.catch(() => null);
					if (dupVote) {
						return 'conflict';
					}
				}
			}
		}

		// Last-Write-Wins por updatedAt (si el registro local es igual o más reciente, no reescribir ni duplicar)
		if (existing && (existing as any).updatedAt && data.updatedAt) {
			const localTime = new Date((existing as any).updatedAt).getTime();
			const remoteTime = new Date(data.updatedAt).getTime();
			if (!Number.isNaN(localTime) && !Number.isNaN(remoteTime) && localTime >= remoteTime) {
				if ((existing as any).syncUuid === syncUuid) {
					return 'conflict';
				}
				if (localTime > remoteTime) {
					return 'conflict';
				}
			}
		}

		const entityInstance: Record<string, any> = existing ? { ...existing } : repo.create();
		const validColumnProps = new Set(
			meta.columns.filter((c) => !c.isPrimary).map((c) => c.propertyName),
		);

		for (const [key, val] of Object.entries(data)) {
			if (!validColumnProps.has(key)) continue;
			if (key === 'updatedAt' || key === 'createdAt' || key === 'deletedAt') {
				entityInstance[key] = val ? new Date(val) : null;
			} else {
				entityInstance[key] = val;
			}
		}

		entityInstance.syncUuid = syncUuid;

		// Resolver relaciones FK usando syncUuid (cache primero)
		if (item.fkRefs) {
			for (const [relProp, ref] of Object.entries(item.fkRefs)) {
				if (!ref?.targetEntity || !ref?.syncUuid) continue;
				const cacheKey = `${ref.targetEntity}:${ref.syncUuid}`;
				let targetEntity = cache?.get(cacheKey);
				if (targetEntity === undefined) {
					targetEntity = await this.findBySyncUuid(manager, ref.targetEntity, ref.syncUuid);
					if (targetEntity && cache) {
						cache.set(cacheKey, targetEntity);
					}
				}
				if (targetEntity) {
					if (
						instituteId &&
						ref.targetEntity === 'Institute' &&
						Number((targetEntity as any).id) !== Number(instituteId)
					) {
						return 'skipped';
					}
					entityInstance[relProp] = targetEntity;
				}
			}
		}

		if (instituteId && validColumnProps.has('instituteId')) {
			entityInstance.instituteId = Number(instituteId);
		}

		if (item.operation === 'DELETE' && !entityInstance.deletedAt) {
			entityInstance.deletedAt = new Date();
		}

		return { entity: entityInstance, syncUuid };
	}

	private async findBySyncUuid(
		manager: EntityManager,
		entityName: string,
		syncUuid: string,
	): Promise<any | null> {
		const meta = this.getEntityMetadataByName(entityName);
		if (!meta) return null;
		return manager
			.getRepository(meta.target)
			.createQueryBuilder('e')
			.withDeleted()
			.where('e.syncUuid = :syncUuid', { syncUuid })
			.getOne();
	}

	private applyInstituteFilter(
		qb: SelectQueryBuilder<any>,
		meta: EntityMetadata,
		instituteId?: number,
	): boolean {
		if (!instituteId) return true;

		if (meta.name === 'Institute') {
			qb.andWhere('e.id = :instId', { instId: instituteId });
			return true;
		}
		if (meta.columns.some((c) => c.propertyName === 'instituteId')) {
			qb.andWhere('e.instituteId = :instId', { instId: instituteId });
			return true;
		}
		if (meta.relations.some((r) => r.propertyName === 'institute')) {
			qb.innerJoin('e.institute', '_instFilter').andWhere('_instFilter.id = :instId', {
				instId: instituteId,
			});
			return true;
		}

		// Entidades hijas cuya pertenencia a institución se hereda por relación padre
		const pathMap: Record<string, string[]> = {
			Group: ['course', 'institute'],
			CourseArea: ['course', 'institute'],
			CourseAreaTeacher: ['course', 'institute'],
			CourseAreaWeeklyHours: ['course', 'institute'],
			UserToCourse: ['course', 'institute'],
			UserToGroup: ['group', 'course', 'institute'],
			UserGuardian: ['student', 'institute'],
			LessonItem: ['lesson', 'institute'],
			Option: ['question', 'institute'],
			Answer: ['user', 'institute'],
			ObservationDescargo: ['observation', 'institute'],
			Poll: ['course', 'institute'],
			PollOption: ['poll', 'course', 'institute'],
			PollVote: ['poll', 'course', 'institute'],
			ElectionCandidate: ['election', 'institute'],
			ElectionVoterRegistry: ['election', 'institute'],
			ElectionBallot: ['election', 'institute'],
			PeriodReportSheetStudent: ['sheet', 'institute'],
			PeriodReportAudit: ['sheet', 'institute'],
			Reinforcement: ['course', 'institute'],
			ReinforcementGradableItem: ['reinforcement', 'course', 'institute'],
			QuizScan: ['quiz', 'institute'],
			InvitationAudit: ['invitation', 'institute'],
		};

		const chain = pathMap[meta.name];
		if (chain && chain.length > 0) {
			// Verify every relation hop exists on metadata before joining
			let currentMeta: EntityMetadata | undefined = meta;
			for (const relName of chain) {
				const rel = currentMeta?.relations.find((r) => r.propertyName === relName);
				if (!rel) {
					this.logger.warn(
						`applyInstituteFilter: relación '${relName}' no encontrada en '${currentMeta?.name}' (origen '${meta.name}')`,
					);
					return false;
				}
				currentMeta = rel.inverseEntityMetadata;
			}

			let alias = 'e';
			chain.forEach((relName, idx) => {
				const nextAlias = `_f${idx}`;
				qb.innerJoin(`${alias}.${relName}`, nextAlias);
				alias = nextAlias;
			});
			qb.andWhere(`${alias}.id = :instId`, { instId: instituteId });
			return true;
		}

		// Catálogos globales sin instituteId (ej. EducationLevel, GovernanceRoleCatalog, SurveyTemplate)
		const globalCatalogs = new Set([
			'EducationLevel',
			'EducationGradeLevel',
			'GovernanceRoleCatalog',
			'SurveyTemplate',
			'SurveySession',
			'SurveyResponse',
		]);
		return globalCatalogs.has(meta.name);
	}

	/**
	 * Cuenta cuántos registros locales pendientes de subir existen posteriores a `sinceIso`.
	 */
	public async countPendingChanges(sinceIso?: string, instituteId?: number): Promise<number> {
		const sinceDate = sinceIso ? new Date(sinceIso) : new Date(0);
		let total = 0;

		for (const entityName of SYNC_ENTITY_ORDER) {
			const meta = this.getEntityMetadataByName(entityName);
			if (!meta) continue;
			const hasUpdatedAt = meta.columns.some((c) => c.propertyName === 'updatedAt');
			const hasSyncUuid = meta.columns.some((c) => c.propertyName === 'syncUuid');
			if (!hasUpdatedAt || !hasSyncUuid) continue;

			const qb = this.dataSource
				.getRepository(meta.target)
				.createQueryBuilder('e')
				.withDeleted()
				.where('e.updatedAt > :since', { since: sinceDate });

			const allowed = this.applyInstituteFilter(qb, meta, instituteId);
			if (!allowed) continue;

			try {
				total += await qb.getCount();
			} catch (_) {
				// Omitir tablas/columnas inexistentes igual que en pullChanges
			}
		}

		return total;
	}

	/**
	 * Devuelve cambios posteriores a `sinceIso` ordenados por dependencias, paginados por cursor
	 * determinista (`entityIndex` + `offset`) y aislados por institución.
	 */
	public async pullChanges(
		sinceIso?: string,
		limit = 500,
		instituteId?: number,
		cursor?: string,
	) {
		const sinceDate = sinceIso ? new Date(sinceIso) : new Date(0);
		const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 1000);
		const items: SyncItemPayload[] = [];
		let hasMore = false;
		let nextCursor: string | null = null;

		let startEntityIndex = 0;
		let startOffset = 0;
		if (cursor) {
			try {
				const decoded = JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
				if (typeof decoded.entityIndex === 'number' && decoded.entityIndex >= 0) {
					startEntityIndex = decoded.entityIndex;
				}
				if (typeof decoded.offset === 'number' && decoded.offset >= 0) {
					startOffset = decoded.offset;
				}
			} catch (_) {}
		}

		for (let entityIndex = startEntityIndex; entityIndex < SYNC_ENTITY_ORDER.length; entityIndex++) {
			const entityName = SYNC_ENTITY_ORDER[entityIndex];
			const offset = entityIndex === startEntityIndex ? startOffset : 0;

			if (items.length >= safeLimit) {
				hasMore = true;
				nextCursor = Buffer.from(
					JSON.stringify({ entityIndex, offset }),
				).toString('base64');
				break;
			}

			const meta = this.getEntityMetadataByName(entityName);
			if (!meta) continue;
			const hasUpdatedAt = meta.columns.some((c) => c.propertyName === 'updatedAt');
			const hasSyncUuid = meta.columns.some((c) => c.propertyName === 'syncUuid');
			if (!hasUpdatedAt || !hasSyncUuid) continue;

			const remaining = safeLimit - items.length;
			const pkProp = meta.primaryColumns[0]?.propertyName || 'id';
			const relNames = meta.relations
				.filter((r) => r.isManyToOne || (r.isOneToOne && r.isOwning))
				.map((r) => r.propertyName);

			const qb = this.dataSource
				.getRepository(meta.target)
				.createQueryBuilder('e')
				.withDeleted()
				.where('e.updatedAt > :since', { since: sinceDate })
				.orderBy('e.updatedAt', 'ASC')
				.addOrderBy(`e.${pkProp}`, 'ASC')
				.skip(offset)
				.take(remaining + 1);

			for (const rel of relNames) {
				qb.leftJoinAndSelect(`e.${rel}`, rel);
			}

			const allowed = this.applyInstituteFilter(qb, meta, instituteId);
			if (!allowed) continue;

			let rows: any[] = [];
			try {
				rows = await qb.getMany();
			} catch (err: any) {
				const msg = String(err?.message || err || '');
				if (
					msg.includes('no such table') ||
					msg.includes('does not exist') ||
					msg.includes('no such column')
				) {
					this.logger.warn(`[SyncService] Omitiendo entidad '${entityName}' en pullChanges: ${msg}`);
					continue;
				}
				throw err;
			}
			if (rows.length > remaining) {
				hasMore = true;
				rows.pop();
				nextCursor = Buffer.from(
					JSON.stringify({ entityIndex, offset: offset + remaining }),
				).toString('base64');
			}

			for (const row of rows as any[]) {
				const data: Record<string, any> = {};
				const fkRefs: Record<string, SyncFkRef> = {};

				for (const col of meta.columns) {
					if (col.isPrimary) continue;
					const val = row[col.propertyName];
					if (val !== undefined) {
						data[col.propertyName] = val instanceof Date ? val.toISOString() : val;
					}
				}

				for (const rel of meta.relations) {
					if (!rel.isManyToOne && !(rel.isOneToOne && rel.isOwning)) continue;
					const relObj = row[rel.propertyName];
					if (relObj && relObj.syncUuid) {
						fkRefs[rel.propertyName] = {
							targetEntity: rel.inverseEntityMetadata.name,
							syncUuid: relObj.syncUuid,
						};
					}
				}

				items.push({
					entityName: meta.name,
					syncUuid: row.syncUuid,
					operation: row.deletedAt ? 'DELETE' : 'UPDATE',
					data,
					fkRefs,
				});
			}

			if (hasMore) {
				break;
			}
		}

		return {
			items,
			hasMore,
			nextCursor,
			serverTime: new Date().toISOString(),
		};
	}

	/**
	 * Indexa archivos locales de uploads en sync_file_manifest calculando su sha256.
	 * Excluye la carpeta `informes/` ya que los boletines oficiales se generan bajo demanda.
	 */
	public async indexLocalUploads(instituteId?: number): Promise<SyncFileManifest[]> {
		const uploadsDir = getUploadsDir();
		if (!existsSync(uploadsDir)) return [];

		// Limpiar registros previos de informes/ si quedaron indexados antes
		await this.fileManifestRepo
			.createQueryBuilder()
			.delete()
			.where('relativePath LIKE :prefix', { prefix: 'informes/%' })
			.execute()
			.catch(() => null);

		const files: string[] = [];
		const instPrefix = instituteId ? `inst_${instituteId}` : null;

		const walk = (dir: string, isRoot = false) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) {
					if (entry.name === 'informes') continue;
					if (isRoot && instPrefix && entry.name.startsWith('inst_') && entry.name !== instPrefix) {
						continue;
					}
					walk(full, false);
				} else if (entry.isFile()) {
					if (isRoot && instituteId && Number(instituteId) !== 1) {
						// Archivos legacy en raíz solo pertenecen a la institución inicial (1)
						continue;
					}
					files.push(full);
				}
			}
		};
		walk(uploadsDir, true);

		const manifests: SyncFileManifest[] = [];
		for (const fullPath of files) {
			const relPath = relative(uploadsDir, fullPath).replace(/\\/g, '/');
			const stats = statSync(fullPath);
			const buf = readFileSync(fullPath);
			const sha256 = createHash('sha256').update(buf).digest('hex');

			let existing = await this.fileManifestRepo.findOne({ where: { sha256 } });
			if (!existing) {
				existing = this.fileManifestRepo.create({
					instituteId: instituteId ?? null,
					sha256,
					relativePath: relPath,
					filename: basename(fullPath),
					mimeType: relPath.toLowerCase().endsWith('.pdf')
						? 'application/pdf'
						: 'application/octet-stream',
					size: stats.size,
					uploadedToTarget: false,
				});
				await this.fileManifestRepo.save(existing);
			} else if (instituteId && !existing.instituteId && relPath.startsWith(`inst_${instituteId}/`)) {
				existing.instituteId = instituteId;
				await this.fileManifestRepo.save(existing);
			}
			manifests.push(existing);
		}
		return manifests;
	}

	public async checkMissingFiles(hashes: string[], instituteId?: number) {
		if (!this.cloudStorage.isGcsEnabled()) {
			await this.indexLocalUploads(instituteId);
		}
		const clean = Array.isArray(hashes) ? hashes.filter(Boolean) : [];
		const missing: string[] = [];
		const present: string[] = [];

		for (const sha of clean) {
			const found = await this.fileManifestRepo.findOne({ where: { sha256: sha } });
			if (
				found &&
				(!instituteId || !found.instituteId || Number(found.instituteId) === Number(instituteId)) &&
				(await this.cloudStorage.exists(found.relativePath))
			) {
				present.push(sha);
			} else {
				missing.push(sha);
			}
		}

		return { missing, present };
	}

	public async saveUploadedFile(
		file: Express.Multer.File,
		expectedSha256?: string,
		relativePath?: string,
		instituteId?: number,
	) {
		if (!file || !file.buffer) {
			throw new BadRequestException('Archivo requerido');
		}
		const actualSha = createHash('sha256').update(file.buffer).digest('hex');
		if (expectedSha256 && expectedSha256.toLowerCase() !== actualSha.toLowerCase()) {
			throw new BadRequestException('El hash sha256 del archivo no coincide');
		}

		let safeRel = normalize(relativePath || file.originalname || `${actualSha}.bin`)
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/');

		if (instituteId) {
			const instFolder = `inst_${Number(instituteId)}`;
			safeRel = safeRel.replace(/^inst_\d+\//, '');
			safeRel = `${instFolder}/${safeRel}`;
		}

		await this.cloudStorage.uploadBuffer(
			safeRel,
			file.buffer,
			file.mimetype || 'application/octet-stream',
		);

		let manifest = await this.fileManifestRepo.findOne({ where: { sha256: actualSha } });
		if (!manifest) {
			manifest = this.fileManifestRepo.create({
				instituteId: instituteId ?? null,
				sha256: actualSha,
				relativePath: safeRel,
				filename: basename(safeRel),
				mimeType: file.mimetype || 'application/octet-stream',
				size: file.size || file.buffer.length,
				uploadedToTarget: true,
			});
		} else {
			if (instituteId && !manifest.instituteId) manifest.instituteId = instituteId;
			manifest.relativePath = safeRel;
			manifest.size = file.size || file.buffer.length;
		}
		await this.fileManifestRepo.save(manifest);

		return {
			sha256: actualSha,
			relativePath: safeRel,
			size: manifest.size,
		};
	}

	public async getFileForDownload(sha256: string, instituteId?: number) {
		if (!this.cloudStorage.isGcsEnabled()) {
			await this.indexLocalUploads(instituteId);
		}
		const manifest = await this.fileManifestRepo.findOne({ where: { sha256 } });
		if (!manifest) {
			throw new NotFoundException('Archivo no encontrado en manifiesto');
		}
		if (
			instituteId &&
			manifest.instituteId &&
			Number(manifest.instituteId) !== Number(instituteId)
		) {
			throw new NotFoundException('Archivo no pertenece a esta institución');
		}
		if (!(await this.cloudStorage.exists(manifest.relativePath))) {
			throw new NotFoundException('Archivo físico no encontrado en almacenamiento');
		}
		return {
			stream: this.cloudStorage.getReadStream(manifest.relativePath),
			filename: manifest.filename || basename(manifest.relativePath),
			mimeType: manifest.mimeType || 'application/octet-stream',
			relativePath: manifest.relativePath,
		};
	}

	/**
	 * Orquesta desde el backend local un paso de sincronización contra un servidor remoto (LAN o Nube).
	 */
	public async executeClientSyncStep(params: {
		step: 'push' | 'pull' | 'upload_files' | 'download_files';
		targetUrl: string;
		targetType: 'lan' | 'cloud';
		authHeader?: string;
		instituteId?: number;
		cursor?: string;
		since?: string;
		batchSize?: number;
	}) {
		const baseUrl = String(params.targetUrl || '').replace(/\/+$/, '');
		if (!baseUrl) {
			throw new BadRequestException('targetUrl es requerido');
		}
		const targetId = `${params.targetType}:${baseUrl}`;
		let state = await this.stateRepo.findOne({ where: { targetId } });
		if (!state) {
			state = this.stateRepo.create({
				targetId,
				targetType: params.targetType,
				targetUrl: baseUrl,
				lastPullAt: null,
				lastPushAt: null,
			});
			await this.stateRepo.save(state);
		}

		const syncApiKey = (process.env.SYNC_API_KEY || '').trim();
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			'X-Institute-Id': String(params.instituteId || 1),
		};
		if (syncApiKey) {
			headers['X-Sync-Key'] = syncApiKey;
		}
		if (params.authHeader) {
			headers['Authorization'] = params.authHeader;
		}

		const safeLimit = Math.min(Math.max(Number(params.batchSize) || 250, 50), 1000);

		if (params.step === 'push') {
			const since =
				params.since ||
				(state.lastPushAt ? state.lastPushAt.toISOString() : new Date(0).toISOString());
			const totalToPush = !params.cursor
				? await this.countPendingChanges(since, params.instituteId)
				: undefined;
			const batch = await this.pullChanges(since, safeLimit, params.instituteId, params.cursor || undefined);
			const items = batch.items || [];
			let lastRemoteResult: any = null;
			if (items.length > 0) {
				const resp = await fetch(`${baseUrl}/api/sync/push`, {
					method: 'POST',
					headers,
					body: JSON.stringify({
						deviceId: getLocalDeviceId(),
						items,
					}),
				});
				if (!resp.ok) {
					throw new BadRequestException(`Error en push remoto (${resp.status})`);
				}
				lastRemoteResult = await resp.json();
			}

			const hasMore = Boolean(batch.hasMore && batch.nextCursor);
			if (!hasMore) {
				const now = batch.serverTime ? new Date(batch.serverTime) : new Date();
				state.lastPushAt = now;
				await this.stateRepo.save(state);

				// Marcar outbox local como sincronizado para el indicador de UI
				await this.outboxRepo
					.createQueryBuilder()
					.update(SyncOutbox)
					.set({ syncedAt: now })
					.where('syncedAt IS NULL')
					.execute()
					.catch(() => null);
			}

			const remaining = await this.outboxRepo.count({ where: { syncedAt: IsNull() } });
			return {
				step: 'push',
				pushed: items.length,
				...(totalToPush !== undefined ? { totalToPush } : {}),
				hasMore,
				nextCursor: batch.nextCursor || null,
				since,
				serverTime: batch.serverTime || null,
				remaining,
				remote: lastRemoteResult,
			};
		}

		if (params.step === 'pull') {
			const since =
				params.since ||
				(state.lastPullAt ? state.lastPullAt.toISOString() : new Date(0).toISOString());
			const cursorParam = params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : '';
			const resp = await fetch(
				`${baseUrl}/api/sync/pull?since=${encodeURIComponent(since)}&limit=${safeLimit}${cursorParam}`,
				{ headers },
			);
			if (!resp.ok) {
				throw new BadRequestException(`Error en pull remoto (${resp.status})`);
			}
			const data = await resp.json();
			const items: SyncItemPayload[] = data.items || [];
			if (items.length > 0) {
				await this.applyRemoteBatch(
					{
						deviceId: 'remote',
						items,
					},
					params.instituteId,
				);
			}

			const hasMore = Boolean(data.hasMore && data.nextCursor);
			if (!hasMore && data.serverTime) {
				state.lastPullAt = new Date(data.serverTime);
				await this.stateRepo.save(state);
			}

			return {
				step: 'pull',
				pulled: items.length,
				hasMore,
				nextCursor: data.nextCursor || null,
				since,
				serverTime: data.serverTime || null,
				lastPullAt: state.lastPullAt,
			};
		}

		if (params.step === 'upload_files') {
			const manifests = await this.indexLocalUploads(params.instituteId);
			const hashes = manifests.map((m) => m.sha256);
			if (hashes.length === 0) {
				return { step: 'upload_files', uploaded: 0 };
			}

			const checkResp = await fetch(`${baseUrl}/api/sync/files/check`, {
				method: 'POST',
				headers,
				body: JSON.stringify({ hashes }),
			});
			if (!checkResp.ok) {
				throw new BadRequestException(`Error verificando archivos remotos (${checkResp.status})`);
			}
			const { missing } = await checkResp.json();
			const missingSet = new Set<string>(missing || []);
			let uploaded = 0;

			for (const manifest of manifests) {
				if (!missingSet.has(manifest.sha256)) {
					if (!manifest.uploadedToTarget) {
						manifest.uploadedToTarget = true;
						await this.fileManifestRepo.save(manifest);
					}
					continue;
				}

				const fullPath = join(getUploadsDir(), manifest.relativePath);
				if (!existsSync(fullPath)) continue;
				const buf = readFileSync(fullPath);
				const form = new FormData();
				form.append('file', new Blob([buf]), manifest.filename || 'file.bin');
				form.append('sha256', manifest.sha256);
				form.append('relativePath', manifest.relativePath);

				const uploadHeaders: Record<string, string> = {
					'X-Institute-Id': String(params.instituteId || 1),
				};
				if (syncApiKey) {
					uploadHeaders['X-Sync-Key'] = syncApiKey;
				}
				if (params.authHeader) {
					uploadHeaders['Authorization'] = params.authHeader;
				}

				const upResp = await fetch(`${baseUrl}/api/sync/files/upload`, {
					method: 'POST',
					headers: uploadHeaders,
					body: form,
				});
				if (upResp.ok) {
					manifest.uploadedToTarget = true;
					await this.fileManifestRepo.save(manifest);
					uploaded++;
				}
			}

			return { step: 'upload_files', uploaded };
		}

		if (params.step === 'download_files') {
			// Descargar archivos referenciados en ActivityEvidence de esta institución que no existan localmente
			const evQb = this.dataSource
				.getRepository('ActivityEvidence')
				.createQueryBuilder('ae')
				.select(['ae.pdfUrl', 'ae.filename'])
				.where('ae.pdfUrl IS NOT NULL');
			if (params.instituteId) {
				evQb.andWhere('ae.instituteId = :instId', { instId: params.instituteId });
			}
			const evidences = await evQb.getMany().catch(() => []);
			let downloaded = 0;

			for (const ev of evidences) {
				const rawUrl: string = ev.pdfUrl || '';
				const rel = rawUrl.replace(/^\/?files\/uploads\//, '').replace(/^\/+/, '');
				if (!rel) continue;
				const localPath = join(getUploadsDir(), rel);
				if (existsSync(localPath)) continue;

				const fileResp = await fetch(`${baseUrl}/files/uploads/${encodeURI(rel)}`, {
					headers: {
						'X-Institute-Id': String(params.instituteId || 1),
						...(syncApiKey ? { 'X-Sync-Key': syncApiKey } : {}),
						...(params.authHeader ? { Authorization: params.authHeader } : {}),
					},
				}).catch(() => null);

				if (fileResp && fileResp.ok) {
					const arrayBuf = await fileResp.arrayBuffer();
					const dir = dirname(localPath);
					if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
					writeFileSync(localPath, Buffer.from(arrayBuf));
					downloaded++;
				}
			}
			await this.indexLocalUploads(params.instituteId);
			return { step: 'download_files', downloaded };
		}

		throw new BadRequestException(`Paso de sincronización desconocido: ${params.step}`);
	}

	/**
	 * Detecta y elimina archivos huérfanos en la carpeta de uploads de la institución
	 * que no estén referenciados por ningún registro activo en la base de datos.
	 */
	public async cleanupOrphanFiles(dryRun = false, instituteId?: number) {
		const targetDir = instituteId ? getInstituteUploadsDir(instituteId) : getUploadsDir();
		if (!existsSync(targetDir)) {
			return { dryRun, orphanCount: 0, deletedCount: 0, freedBytes: 0, freedMB: 0 };
		}

		const candidateFiles = readdirSync(targetDir, { withFileTypes: true })
			.filter((e) => e.isFile())
			.map((e) => e.name);

		if (candidateFiles.length === 0) {
			return { dryRun, orphanCount: 0, deletedCount: 0, freedBytes: 0, freedMB: 0 };
		}

		// Recolectar todo el texto/JSON/URLs de todas las columnas de texto activas en entityMetadatas
		const quote = (id: string) => `"${id}"`;
		let corpus = '';
		for (const meta of this.dataSource.entityMetadatas) {
			if (
				meta.tableName === 'sync_outbox' ||
				meta.tableName === 'sync_state' ||
				meta.tableName === 'sync_file_manifest'
			) {
				continue;
			}
			const textCols = meta.columns.filter((c) => {
				if (
					c.propertyName === 'syncUuid' ||
					c.propertyName === 'originDeviceId' ||
					c.propertyName === 'password'
				) {
					return false;
				}
				const t = String(c.type || '').toLowerCase();
				return (
					t === 'text' ||
					t === 'varchar' ||
					t === 'simple-json' ||
					t === 'json' ||
					t === 'jsonb' ||
					c.type === String
				);
			});
			if (textCols.length === 0) continue;

			const hasDeletedAt = meta.columns.some((c) => c.propertyName === 'deletedAt');
			const selectList = textCols.map((c) => quote(c.databaseName)).join(', ');
			const whereClause = hasDeletedAt ? ` WHERE ${quote('deletedAt')} IS NULL` : '';
			const rows: Array<Record<string, any>> = await this.dataSource
				.query(`SELECT ${selectList} FROM ${quote(meta.tableName)}${whereClause}`)
				.catch(() => []);

			for (const row of rows) {
				for (const val of Object.values(row)) {
					if (typeof val === 'string' && val.length > 0) {
						corpus += '\n' + val;
					}
				}
			}
		}

		const orphans: Array<{ filename: string; size: number }> = [];
		let freedBytes = 0;

		for (const filename of candidateFiles) {
			if (!corpus.includes(filename)) {
				const fullPath = join(targetDir, filename);
				const size = statSync(fullPath).size;
				orphans.push({ filename, size });
				freedBytes += size;
			}
		}

		let deletedCount = 0;
		if (!dryRun) {
			const relPrefix = instituteId ? `inst_${Number(instituteId)}/` : '';
			for (const orphan of orphans) {
				try {
					unlinkSync(join(targetDir, orphan.filename));
					await this.fileManifestRepo
						.delete({ relativePath: `${relPrefix}${orphan.filename}` })
						.catch(() => null);
					deletedCount++;
				} catch (_) {}
			}
		}

		return {
			dryRun,
			orphanCount: orphans.length,
			deletedCount,
			freedBytes,
			freedMB: Math.round((freedBytes / (1024 * 1024)) * 100) / 100,
			sample: orphans.slice(0, 20).map((o) => o.filename),
		};
	}
}
