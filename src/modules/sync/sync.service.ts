import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
	OnModuleInit,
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
import {
	allocateNextMarkerCode,
	isStudentRole,
} from '../users/marker-code.util';
import {
	DataSource,
	EntityManager,
	EntityMetadata,
	IsNull,
	LessThanOrEqual,
	Repository,
	SelectQueryBuilder,
} from 'typeorm';
import { NetworkDiscoveryService } from '../../common/services/network-discovery.service';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { getLocalDeviceId } from '../../common/utils/device-id.util';
import {
	getInstituteUploadsDir,
	getUploadsDir,
} from '../../common/utils/paths.util';
import { SyncFileManifest } from './entities/sync-file-manifest.entity';
import { SyncOutbox } from './entities/sync-outbox.entity';
import { SyncState } from './entities/sync-state.entity';
import {
	SYNC_BASE_ENTITIES,
	SYNC_ENTITY_ORDER,
	SYNC_SCHEMA_VERSION,
} from './sync.constants';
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

export interface ClientSyncJobState {
	isSyncing: boolean;
	cancelRequested: boolean;
	progress: number;
	currentStep: string;
	stepMessage: string;
	errorMessage: string;
	startedAt: string | null;
	finishedAt: string | null;
	lastSyncAt: string | null;
	results: Record<string, any>;
}

@Injectable()
export class SyncService implements OnModuleInit {
	private readonly logger = new Logger(SyncService.name);
	private clientJob: ClientSyncJobState = {
		isSyncing: false,
		cancelRequested: false,
		progress: 0,
		currentStep: 'idle',
		stepMessage: '',
		errorMessage: '',
		startedAt: null,
		finishedAt: null,
		lastSyncAt: null,
		results: {},
	};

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
		private readonly subscriptionsService: SubscriptionsService,
	) {}

	async onModuleInit() {
		if (this.dataSource?.options?.type === 'sqlite') {
			await this.dataSource
				.query('PRAGMA journal_mode = WAL;')
				.catch(() => null);
			await this.dataSource
				.query('PRAGMA busy_timeout = 5000;')
				.catch(() => null);
		}
	}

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
	 * Resuelve el instituteId efectivo en el servidor remoto/local a partir del usuario autenticado
	 * o de los headers X-Institute-Uuid / X-User-Uuid cuando autentica con SYNC_API_KEY.
	 * - Decisión 1A: Si la institución no existe en la nube y el dueño/director envía el lote de creación,
	 *   provisiona automáticamente la institución en la nube con su propio ID autoincremental.
	 * - Decisión 2B: Si el usuario fue creado en un servidor LAN y aún no existe en la nube,
	 *   rechaza la sincronización con un mensaje claro para evitar datos huérfanos.
	 */
	public async resolveSyncInstituteId(
		user: any,
		options?: {
			allowProvisionFromBatch?: SyncPushDto;
			requireExisting?: boolean;
			checkCloudUser?: boolean;
		},
	): Promise<number | null> {
		if (user?.rol !== 'sync_client') {
			const id = user?.institute?.id ? Number(user.institute.id) : null;
			if (!id) {
				throw new ForbiddenException(
					'El usuario no tiene una institución asociada.',
				);
			}
			return id;
		}

		const instUuid: string | undefined = user?._syncInstituteUuid;
		const userSyncUuid: string | undefined = user?._syncUserUuid;
		const syncTarget: string | undefined = user?._syncTarget;
		const fallbackInstId = user?.institute?.id
			? Number(user.institute.id)
			: null;

		const isCloudContext =
			syncTarget === 'cloud' ||
			(this.dataSource?.options?.type || 'sqlite').toLowerCase() !== 'sqlite';

		// Clientes heredados sin X-Institute-Uuid
		if (!instUuid) {
			if (!fallbackInstId && options?.requireExisting) {
				throw new ForbiddenException(
					'No se pudo determinar la institución para sincronizar.',
				);
			}
			return fallbackInstId;
		}

		const instRepo = this.dataSource.getRepository('Institute');
		const existingInst: any = await instRepo
			.createQueryBuilder('i')
			.withDeleted()
			.where('i.syncUuid = :su', { su: instUuid })
			.getOne()
			.catch(() => null);

		if (existingInst) {
			if (options?.checkCloudUser && isCloudContext && userSyncUuid) {
				const userRepo = this.dataSource.getRepository('User');
				const existingUser: any = await userRepo
					.createQueryBuilder('u')
					.withDeleted()
					.leftJoinAndSelect('u.institute', 'inst')
					.where('u.syncUuid = :su', { su: userSyncUuid })
					.getOne()
					.catch(() => null);

				if (!existingUser) {
					const instUserCount = await userRepo
						.createQueryBuilder('u')
						.withDeleted()
						.innerJoin('u.institute', 'inst')
						.where('inst.id = :instId', { instId: existingInst.id })
						.getCount()
						.catch(() => 1);
					const batchUserItem = options?.allowProvisionFromBatch?.items?.find(
						(it) =>
							it?.entityName === 'User' &&
							(it?.syncUuid === userSyncUuid ||
								it?.data?.syncUuid === userSyncUuid),
					);
					const batchRol = String(batchUserItem?.data?.rol || '').toLowerCase();
					const canBootstrapOwner =
						instUserCount === 0 && batchRol === 'director';

					if (!canBootstrapOwner) {
						throw new ForbiddenException({
							code: 'CLOUD_USER_NOT_SYNCED',
							message:
								'Tu cuenta fue creada en un servidor local (LAN) y aún no existe en la nube. Sincroniza primero con el servidor de tu institución o espera a que el administrador suba los datos a la nube.',
						});
					}
				}
				if (
					existingUser.institute?.id &&
					Number(existingUser.institute.id) !== Number(existingInst.id)
				) {
					throw new ForbiddenException(
						'El usuario no pertenece a esta institución.',
					);
				}
			}
			return Number(existingInst.id);
		}

		// La institución aún no existe en este servidor (ej. primera subida de institución offline a la nube)
		const batchItems = options?.allowProvisionFromBatch?.items;
		if (Array.isArray(batchItems) && batchItems.length > 0) {
			const instItem = batchItems.find(
				(it) =>
					it?.entityName === 'Institute' &&
					(it?.syncUuid === instUuid || it?.data?.syncUuid === instUuid),
			);

			if (instItem) {
				if (isCloudContext && userSyncUuid) {
					const ownerUuid = instItem.fkRefs?.owner?.syncUuid;
					const userItem = batchItems.find(
						(it) =>
							it?.entityName === 'User' &&
							(it?.syncUuid === userSyncUuid ||
								it?.data?.syncUuid === userSyncUuid),
					);
					const userRol = String(userItem?.data?.rol || '').toLowerCase();
					const isOwnerOrDirector =
						(ownerUuid && ownerUuid === userSyncUuid) || userRol === 'director';

					if (!isOwnerOrDirector) {
						throw new ForbiddenException({
							code: 'CLOUD_USER_NOT_SYNCED',
							message:
								'Tu institución y tu cuenta fueron creadas en una red local (LAN) y aún no han sido subidas a la nube. Sincroniza primero con el servidor de tu institución o espera a que el administrador suba los datos a la nube.',
						});
					}
				}

				const provisionedId = await runInsideSyncApply(async () => {
					const meta = this.getEntityMetadataByName('Institute');
					if (!meta) return null;
					const validCols = new Set(
						meta.columns.filter((c) => !c.isPrimary).map((c) => c.propertyName),
					);
					const newInst = instRepo.create() as Record<string, any>;
					const rawData = instItem.data || {};
					for (const [k, v] of Object.entries(rawData)) {
						if (!validCols.has(k)) continue;
						if (k === 'createdAt' || k === 'updatedAt' || k === 'deletedAt') {
							newInst[k] = v ? new Date(v as any) : null;
						} else {
							newInst[k] = v;
						}
					}
					newInst.syncUuid = instUuid;
					if (newInst.exist === undefined) newInst.exist = true;
					const saved: any = await instRepo.save(newInst);
					return Number(saved.id);
				}, options?.allowProvisionFromBatch?.deviceId || 'cloud_provision');

				if (provisionedId) {
					return provisionedId;
				}
			}
		}

		if (options?.requireExisting) {
			throw new NotFoundException(
				'La institución aún no ha sido registrada en la nube.',
			);
		}
		return null;
	}

	private async buildRemoteSyncHeaders(params: {
		instituteId?: number;
		targetType: 'lan' | 'cloud';
		authHeader?: string;
		remoteAuthToken?: string;
		userSyncUuid?: string;
		contentType?: string | null;
	}): Promise<Record<string, string>> {
		const syncApiKey = (process.env.SYNC_API_KEY || '').trim();
		const effectiveAuthHeader = params.remoteAuthToken
			? params.remoteAuthToken.startsWith('Bearer ')
				? params.remoteAuthToken
				: `Bearer ${params.remoteAuthToken}`
			: params.authHeader;

		const headers: Record<string, string> = {
			'X-Institute-Id': String(params.instituteId || 1),
			'X-Sync-Target': params.targetType,
		};
		if (params.contentType !== null) {
			headers['Content-Type'] = params.contentType || 'application/json';
		}
		if (params.instituteId) {
			const instRow: any = await this.dataSource
				.getRepository('Institute')
				.createQueryBuilder('i')
				.select(['i.id', 'i.syncUuid'])
				.where('i.id = :id', { id: params.instituteId })
				.getOne()
				.catch(() => null);
			if (instRow?.syncUuid) {
				headers['X-Institute-Uuid'] = String(instRow.syncUuid);
			}
		}
		if (params.userSyncUuid) {
			headers['X-User-Uuid'] = String(params.userSyncUuid);
		}
		if (syncApiKey) {
			headers['X-Sync-Key'] = syncApiKey;
		}
		if (effectiveAuthHeader) {
			headers['Authorization'] = effectiveAuthHeader;
		}
		return headers;
	}

	private async throwRemoteSyncError(
		resp: Response,
		fallbackPrefix: string,
	): Promise<never> {
		let remoteMsg = '';
		try {
			const body: any = await resp.json();
			remoteMsg = Array.isArray(body?.message)
				? body.message.join(', ')
				: body?.message || '';
		} catch (_) {
			// Ignorar si no es JSON
		}
		const msg = remoteMsg || `${fallbackPrefix} (${resp.status})`;
		if (resp.status === 401) {
			throw new BadRequestException(
				remoteMsg ||
					'No autorizado en el servidor remoto. Si tu cuenta fue creada en una red local (LAN), sincroniza primero con el servidor de tu institución o inicia sesión nuevamente con internet.',
			);
		}
		if (resp.status === 403) {
			throw new ForbiddenException(msg);
		}
		throw new BadRequestException(msg);
	}

	/**
	 * Recibe un lote de cambios remotos y los aplica transaccionalmente respetando dependencias
	 * y aislamiento estricto por instituteId.
	 */
	public async applyRemoteBatch(
		dto: SyncPushDto,
		instituteId?: number,
		callerUser?: any,
	) {
		const items = Array.isArray(dto?.items) ? dto.items : [];
		if (items.length === 0) {
			return {
				applied: 0,
				skipped: 0,
				conflicts: 0,
				serverTime: new Date().toISOString(),
			};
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
			await this.prefetchBatchEntities(
				this.dataSource.manager,
				sorted,
				entityCache,
			);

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
				const pendingSaveMap = new Map<
					string,
					{ entity: any; syncUuid: string; isNew: boolean }
				>();

				for (const item of groupItems) {
					try {
						const prep = await this.prepareSingleItem(
							this.dataSource.manager,
							meta,
							item,
							instituteId,
							entityCache,
							callerUser,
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

				const newEntries = toSave.filter((x) => x.isNew);
				const updateEntries = toSave.filter((x) => !x.isNew);
				const fallbackEntries: typeof toSave = [];

				if (newEntries.length > 0) {
					const insertChunkSize = Math.max(
						10,
						Math.min(150, Math.floor(850 / Math.max(1, meta.columns.length))),
					);
					const applyBulkInsert = async (mgr: EntityManager) => {
						const entityRepo = mgr.getRepository(meta.target);
						for (
							let offset = 0;
							offset < newEntries.length;
							offset += insertChunkSize
						) {
							const slice = newEntries.slice(offset, offset + insertChunkSize);
							try {
								await entityRepo
									.createQueryBuilder()
									.insert()
									.into(meta.target)
									.values(slice.map((x) => x.entity))
									.execute();
							} catch (_sliceErr) {
								fallbackEntries.push(...slice);
							}
						}
						const insertedUuids = newEntries
							.filter((x) => !fallbackEntries.includes(x))
							.map((x) => x.syncUuid);
						if (insertedUuids.length > 0) {
							for (let uOff = 0; uOff < insertedUuids.length; uOff += 200) {
								const uSlice = insertedUuids.slice(uOff, uOff + 200);
								const insertedRows = await entityRepo
									.createQueryBuilder('e')
									.withDeleted()
									.where('e.syncUuid IN (:...uuids)', { uuids: uSlice })
									.getMany();
								for (const row of insertedRows as any[]) {
									if (row?.syncUuid) {
										entityCache.set(`${entityName}:${row.syncUuid}`, row);
									}
								}
							}
							applied += insertedUuids.length;
						}
					};

					if (this.dataSource.options.type === 'sqlite') {
						await this.dataSource.transaction(applyBulkInsert);
					} else {
						await applyBulkInsert(this.dataSource.manager);
					}
				}

				const saveEntries = [...updateEntries, ...fallbackEntries];
				if (saveEntries.length > 0) {
					try {
						const entitiesToSave = saveEntries.map((x) => x.entity);
						const saved =
							this.dataSource.options.type === 'sqlite'
								? await this.dataSource.transaction(async (txManager) =>
										txManager
											.getRepository(meta.target)
											.save(entitiesToSave, { chunk: 250 }),
									)
								: await repo.save(entitiesToSave, { chunk: 250 });
						for (let k = 0; k < saveEntries.length; k++) {
							const savedRow = saved[k] || saveEntries[k].entity;
							entityCache.set(
								`${entityName}:${saveEntries[k].syncUuid}`,
								savedRow,
							);
						}
						applied += saveEntries.length;
					} catch (_bulkErr) {
						for (const entry of saveEntries) {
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
			}
		}, dto.deviceId);

		return {
			applied,
			skipped,
			conflicts,
			serverTime: new Date().toISOString(),
		};
	}

	private getEntityMetadataByName(
		entityName: string,
	): EntityMetadata | undefined {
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
		callerUser?: any,
	): Promise<
		'skipped' | 'conflict' | { entity: any; syncUuid: string; isNew: boolean }
	> {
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
				if (
					targetInst &&
					Number((targetInst as any).id) !== Number(instituteId)
				) {
					return 'skipped';
				}
			}
			if (
				data.instituteId &&
				Number(data.instituteId) !== Number(instituteId)
			) {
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
				const qb = repo
					.createQueryBuilder('u')
					.withDeleted()
					.where('u.code = :code', { code: data.code });
				if (instituteId) {
					qb.innerJoin('u.institute', 'inst').andWhere('inst.id = :instId', {
						instId: instituteId,
					});
				}
				existing = await qb.getOne();
			}
			if (!existing && data.document) {
				const qb = repo
					.createQueryBuilder('u')
					.withDeleted()
					.where('u.document = :document', { document: data.document });
				if (instituteId) {
					qb.innerJoin('u.institute', 'inst').andWhere('inst.id = :instId', {
						instId: instituteId,
					});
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
			const hasInstCol = meta.columns.some(
				(c) => c.propertyName === 'instituteId',
			);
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
			if (
				meta.name === 'PeriodReportSheet' &&
				item.fkRefs.course?.syncUuid &&
				item.fkRefs.period?.syncUuid &&
				data.year
			) {
				const course = await this.findBySyncUuid(
					manager,
					'Course',
					item.fkRefs.course.syncUuid,
				);
				const period = await this.findBySyncUuid(
					manager,
					'Period',
					item.fkRefs.period.syncUuid,
				);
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
			} else if (
				meta.name === 'PeriodReportSheetStudent' &&
				item.fkRefs.sheet?.syncUuid &&
				item.fkRefs.student?.syncUuid
			) {
				const sheet = await this.findBySyncUuid(
					manager,
					'PeriodReportSheet',
					item.fkRefs.sheet.syncUuid,
				);
				const student = await this.findBySyncUuid(
					manager,
					'User',
					item.fkRefs.student.syncUuid,
				);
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
			} else if (
				meta.name === 'AttendanceRecord' &&
				item.fkRefs.session?.syncUuid &&
				item.fkRefs.student?.syncUuid
			) {
				const session = await this.findBySyncUuid(
					manager,
					'AttendanceSession',
					item.fkRefs.session.syncUuid,
				);
				const student = await this.findBySyncUuid(
					manager,
					'User',
					item.fkRefs.student.syncUuid,
				);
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
			} else if (
				meta.name === 'StudentCriterionScore' &&
				item.fkRefs.student?.syncUuid &&
				item.fkRefs.criterion?.syncUuid
			) {
				const student = await this.findBySyncUuid(
					manager,
					'User',
					item.fkRefs.student.syncUuid,
				);
				const criterion = await this.findBySyncUuid(
					manager,
					'Criterion',
					item.fkRefs.criterion.syncUuid,
				);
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
			} else if (
				meta.name === 'UserToCourse' &&
				item.fkRefs.user?.syncUuid &&
				item.fkRefs.course?.syncUuid
			) {
				const u = await this.findBySyncUuid(
					manager,
					'User',
					item.fkRefs.user.syncUuid,
				);
				const c = await this.findBySyncUuid(
					manager,
					'Course',
					item.fkRefs.course.syncUuid,
				);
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
			} else if (
				meta.name === 'UserToGroup' &&
				item.fkRefs.user?.syncUuid &&
				item.fkRefs.group?.syncUuid
			) {
				const u = await this.findBySyncUuid(
					manager,
					'User',
					item.fkRefs.user.syncUuid,
				);
				const g = await this.findBySyncUuid(
					manager,
					'Group',
					item.fkRefs.group.syncUuid,
				);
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
			const voterRef =
				item.fkRefs.voter?.syncUuid || item.fkRefs.student?.syncUuid;
			if (electionRef && voterRef) {
				const election = await this.findBySyncUuid(
					manager,
					'Election',
					electionRef,
				);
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
		const isBootstrapPlaceholder =
			existing && (existing as any).originDeviceId === 'cloud_restore';
		if (
			existing &&
			!isBootstrapPlaceholder &&
			(existing as any).updatedAt &&
			data.updatedAt
		) {
			const localTime = new Date((existing as any).updatedAt).getTime();
			const remoteTime = new Date(data.updatedAt).getTime();
			if (
				!Number.isNaN(localTime) &&
				!Number.isNaN(remoteTime) &&
				localTime >= remoteTime
			) {
				if ((existing as any).syncUuid === syncUuid) {
					return 'conflict';
				}
				if (localTime > remoteTime) {
					return 'conflict';
				}
			}
		}

		const entityInstance: Record<string, any> = existing
			? { ...existing }
			: repo.create();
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

		// Seguridad en sincronización: impedir escalamiento de privilegios (admin/superadmin y roles) vía push
		if (meta.name === 'User' && callerUser) {
			const incomingRol = String(entityInstance.rol || '')
				.trim()
				.toLowerCase();
			const existingRol = String((existing as any)?.rol || '')
				.trim()
				.toLowerCase();
			const callerRol = String(callerUser?.rol || '')
				.trim()
				.toLowerCase();
			const isPrivilegedPushCaller =
				callerRol === 'sync_client' ||
				callerRol === 'director' ||
				callerRol === 'admin' ||
				callerRol === 'superadmin';

			if (existing) {
				// Nunca permitir que un push cambie hacia o desde admin/superadmin,
				// ni que un usuario no privilegiado modifique el rol existente.
				if (
					!isPrivilegedPushCaller ||
					['superadmin', 'admin'].includes(incomingRol) ||
					['superadmin', 'admin'].includes(existingRol)
				) {
					entityInstance.rol = (existing as any).rol;
				}
			} else {
				// Usuario nuevo desde push: nunca permitir crear admin ni superadmin vía sync.
				if (['superadmin', 'admin'].includes(incomingRol)) {
					return 'skipped';
				}
				if (
					!isPrivilegedPushCaller &&
					incomingRol !== 'student' &&
					incomingRol !== 'user'
				) {
					entityInstance.rol = 'user';
				}
			}
		}

		if (meta.name === 'User' && !existing && !entityInstance.password) {
			entityInstance.password =
				'$2a$10$7EqJtq98hPqEX7fNZaFWoOHi6A8l2V6lV0x2e2o1l0bH0sY0u0e2.';
		}

		// Resolver relaciones FK usando syncUuid (cache primero)
		if (item.fkRefs) {
			for (const [relProp, ref] of Object.entries(item.fkRefs)) {
				if (!ref?.targetEntity || !ref?.syncUuid) continue;
				const cacheKey = `${ref.targetEntity}:${ref.syncUuid}`;
				let targetEntity = cache?.get(cacheKey);
				if (targetEntity === undefined) {
					targetEntity = await this.findBySyncUuid(
						manager,
						ref.targetEntity,
						ref.syncUuid,
					);
					if (targetEntity && cache) {
						cache.set(cacheKey, targetEntity);
					}
				}
				if (targetEntity) {
					if (relProp === '__gradable') {
						entityInstance.gradableId = Number((targetEntity as any).id);
						continue;
					}
					if (relProp.startsWith('__raw_')) {
						const colName = relProp.slice(6);
						entityInstance[colName] = Number((targetEntity as any).id);
						continue;
					}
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

		if (meta.name === 'User') {
			if (item.operation === 'DELETE') {
				entityInstance.markerCode = null;
			} else {
				const resolvedInstId = Number(
					entityInstance.institute?.id ??
						entityInstance.instituteId ??
						instituteId ??
						0,
				);
				if (resolvedInstId > 0) {
					if (
						entityInstance.markerCode !== null &&
						entityInstance.markerCode !== undefined
					) {
						const conflictQb = manager
							.getRepository('User')
							.createQueryBuilder('u')
							.withDeleted()
							.select('u.id', 'id')
							.where('u.instituteId = :instId', { instId: resolvedInstId })
							.andWhere('u.markerCode = :markerCode', {
								markerCode: Number(entityInstance.markerCode),
							});
						if (existing?.id) {
							conflictQb.andWhere('u.id != :existingId', {
								existingId: existing.id,
							});
						}
						const conflict = await conflictQb.getRawOne();
						if (conflict) {
							entityInstance.markerCode = await allocateNextMarkerCode(
								manager,
								resolvedInstId,
							);
						}
					} else if (isStudentRole(entityInstance.rol)) {
						entityInstance.markerCode = await allocateNextMarkerCode(
							manager,
							resolvedInstId,
						);
					}
				}
			}
		}

		return { entity: entityInstance, syncUuid, isNew: !existing };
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
			qb.innerJoin('e.institute', '_instFilter').andWhere(
				'_instFilter.id = :instId',
				{
					instId: instituteId,
				},
			);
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
			ObservationDescargo: ['observacion', 'curso', 'institute'],
			Observation: ['curso', 'institute'],
			AttendanceRecord: ['session', 'institute'],
			LessonPlan: ['lesson', 'institute'],
			StudentCriterionPermission: ['activity', 'lesson', 'institute'],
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
				const rel = currentMeta?.relations.find(
					(r) => r.propertyName === relName,
				);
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
			'FixedOrderGrant',
		]);
		return globalCatalogs.has(meta.name);
	}

	private static readonly YEAR_PATH_MAP: Record<string, string[]> = {
		LessonItem: ['lesson'],
		LessonPlan: ['lesson'],
		Material: ['lesson'],
		Activity: ['lesson'],
		ActivityEvidence: ['activity', 'lesson'],
		Quiz: ['lesson'],
		QuizScan: ['quiz', 'lesson'],
		Question: ['quiz', 'lesson'],
		Option: ['question', 'quiz', 'lesson'],
		Answer: ['question', 'quiz', 'lesson'],
		Criterion: ['activity', 'lesson'],
		StudentCriterionScore: ['activity', 'lesson'],
		StudentCriterionPermission: ['activity', 'lesson'],
		ReinforcementGradableItem: ['reinforcement'],
		AttendanceRecord: ['session'],
		PeriodReportSheetStudent: ['sheet'],
		PollOption: ['poll'],
		PollVote: ['poll'],
		SurveyResponse: ['session'],
		ElectionCandidate: ['election'],
		ElectionVoterRegistry: ['election'],
		ElectionBallot: ['election'],
	};

	private applyYearFilter(
		qb: SelectQueryBuilder<any>,
		meta: EntityMetadata,
		year?: number,
		includeBase = true,
	): boolean {
		if (!year || !Number.isFinite(year)) return true;

		if (SYNC_BASE_ENTITIES.has(meta.name)) {
			return includeBase;
		}

		if (meta.columns.some((c) => c.propertyName === 'year')) {
			qb.andWhere('e.year = :syncYear', { syncYear: year });
			return true;
		}

		const chain = SyncService.YEAR_PATH_MAP[meta.name];
		if (chain && chain.length > 0) {
			let currentMeta: EntityMetadata | undefined = meta;
			for (const relName of chain) {
				const rel = currentMeta?.relations.find(
					(r) => r.propertyName === relName,
				);
				if (!rel) return false;
				currentMeta = rel.inverseEntityMetadata;
			}
			let alias = 'e';
			chain.forEach((relName, idx) => {
				const nextAlias = `_y${idx}`;
				qb.innerJoin(`${alias}.${relName}`, nextAlias);
				alias = nextAlias;
			});
			qb.andWhere(`${alias}.year = :syncYear`, { syncYear: year });
			return true;
		}

		const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
		const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

		if (meta.name === 'ObservationDescargo') {
			qb.innerJoin('e.observacion', '_obsYear').andWhere(
				'_obsYear.createdAt BETWEEN :yearStart AND :yearEnd',
				{ yearStart, yearEnd },
			);
			return true;
		}

		if (meta.columns.some((c) => c.propertyName === 'createdAt')) {
			qb.andWhere('e.createdAt BETWEEN :yearStart AND :yearEnd', {
				yearStart,
				yearEnd,
			});
			return true;
		}

		return true;
	}

	/**
	 * Cuenta cuántos registros locales pendientes de subir existen posteriores a `sinceIso`.
	 */
	public async countPendingChanges(
		sinceIso?: string,
		instituteId?: number,
	): Promise<number> {
		const sinceDate = sinceIso ? new Date(sinceIso) : new Date(0);
		let total = 0;

		for (const entityName of SYNC_ENTITY_ORDER) {
			const meta = this.getEntityMetadataByName(entityName);
			if (!meta) continue;
			const hasUpdatedAt = meta.columns.some(
				(c) => c.propertyName === 'updatedAt',
			);
			const hasSyncUuid = meta.columns.some(
				(c) => c.propertyName === 'syncUuid',
			);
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
		year?: number,
		includeBase = true,
	) {
		const sinceDate = sinceIso ? new Date(sinceIso) : new Date(0);
		const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 3000);
		const items: SyncItemPayload[] = [];
		let hasMore = false;
		let nextCursor: string | null = null;

		let startEntityIndex = 0;
		let startOffset = 0;
		let startLastUpdatedAt: Date | null = null;
		let startLastId: number | string | null = null;
		if (cursor) {
			try {
				const decoded = JSON.parse(
					Buffer.from(cursor, 'base64').toString('utf8'),
				);
				if (
					typeof decoded.entityIndex === 'number' &&
					decoded.entityIndex >= 0
				) {
					startEntityIndex = decoded.entityIndex;
				}
				if (typeof decoded.offset === 'number' && decoded.offset >= 0) {
					startOffset = decoded.offset;
				}
				if (decoded.lastUpdatedAt) {
					const parsed = new Date(decoded.lastUpdatedAt);
					if (!Number.isNaN(parsed.getTime())) {
						startLastUpdatedAt = parsed;
					}
				}
				if (decoded.lastId !== undefined && decoded.lastId !== null) {
					startLastId = decoded.lastId;
				}
			} catch (_) {}
		}

		for (
			let entityIndex = startEntityIndex;
			entityIndex < SYNC_ENTITY_ORDER.length;
			entityIndex++
		) {
			const entityName = SYNC_ENTITY_ORDER[entityIndex];
			const isResumeEntity = entityIndex === startEntityIndex;
			const offset = isResumeEntity ? startOffset : 0;
			const useKeyset = Boolean(
				isResumeEntity && startLastUpdatedAt && startLastId !== null,
			);

			if (items.length >= safeLimit) {
				hasMore = true;
				nextCursor = Buffer.from(
					JSON.stringify(
						useKeyset
							? {
									entityIndex,
									lastUpdatedAt: startLastUpdatedAt!.toISOString(),
									lastId: startLastId,
								}
							: { entityIndex, offset },
					),
				).toString('base64');
				break;
			}

			const meta = this.getEntityMetadataByName(entityName);
			if (!meta) continue;
			const hasUpdatedAt = meta.columns.some(
				(c) => c.propertyName === 'updatedAt',
			);
			const hasSyncUuid = meta.columns.some(
				(c) => c.propertyName === 'syncUuid',
			);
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
				.take(remaining + 1);

			if (useKeyset) {
				qb.andWhere(
					`(e.updatedAt > :lastUpdatedAt OR (e.updatedAt = :lastUpdatedAt AND e.${pkProp} > :lastId))`,
					{
						lastUpdatedAt: startLastUpdatedAt,
						lastId: startLastId,
					},
				);
			} else if (offset > 0) {
				qb.skip(offset);
			}

			for (const rel of relNames) {
				qb.leftJoinAndSelect(`e.${rel}`, rel);
			}

			if (meta.name === 'User') {
				qb.addSelect('e.password');
			}

			const allowed = this.applyInstituteFilter(qb, meta, instituteId);
			if (!allowed) continue;

			const allowedByYear = this.applyYearFilter(qb, meta, year, includeBase);
			if (!allowedByYear) continue;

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
					this.logger.warn(
						`[SyncService] Omitiendo entidad '${entityName}' en pullChanges: ${msg}`,
					);
					continue;
				}
				throw err;
			}
			if (rows.length > remaining) {
				hasMore = true;
				rows.pop();
				const lastRow = rows[rows.length - 1];
				const lastRowUpdatedAt = lastRow?.updatedAt
					? new Date(lastRow.updatedAt)
					: null;
				const lastRowId = lastRow?.[pkProp];
				nextCursor = Buffer.from(
					JSON.stringify(
						lastRowUpdatedAt && lastRowId !== undefined && lastRowId !== null
							? {
									entityIndex,
									lastUpdatedAt: lastRowUpdatedAt.toISOString(),
									lastId: lastRowId,
								}
							: { entityIndex, offset: offset + remaining },
					),
				).toString('base64');
			}

			const rawFkMap = new Map<string, string>();
			const collectIds = (entityKey: string, ids: Set<number>) => {
				if (ids.size === 0) return null;
				return this.dataSource
					.getRepository(entityKey)
					.createQueryBuilder('x')
					.withDeleted()
					.select(['x.id', 'x.syncUuid'])
					.where('x.id IN (:...ids)', { ids: Array.from(ids) })
					.getMany()
					.then((list: any[]) => {
						for (const item of list) {
							if (item?.id && item?.syncUuid) {
								rawFkMap.set(`${entityKey}:${item.id}`, item.syncUuid);
							}
						}
					})
					.catch(() => null);
			};

			if (rows.length > 0) {
				const lookups: Array<Promise<any>> = [];
				const batchIds: Record<string, Set<number>> = {};
				const addId = (ent: string, rawVal: any) => {
					const n = Number(rawVal);
					if (!Number.isFinite(n) || n <= 0) return;
					if (!batchIds[ent]) batchIds[ent] = new Set<number>();
					batchIds[ent].add(n);
				};

				if (
					meta.name === 'Grade' ||
					meta.name === 'ReinforcementGradableItem'
				) {
					for (const r of rows as any[]) {
						const gType = String(r?.gradableType || '').toLowerCase();
						if (gType === 'quiz') addId('Quiz', r?.gradableId);
						else if (gType === 'activity') addId('Activity', r?.gradableId);
					}
				} else if (meta.name === 'LessonItem') {
					for (const r of rows as any[]) {
						const cType = String(r?.contentType || '').toUpperCase();
						if (cType === 'QUIZ') addId('Quiz', r?.contentId);
						else if (cType === 'ACTIVITY') addId('Activity', r?.contentId);
						else if (cType === 'MATERIAL') addId('Material', r?.contentId);
					}
				} else if (
					meta.name === 'PeriodReportUnlockGrant' ||
					meta.name === 'PeriodReportAudit'
				) {
					for (const r of rows as any[]) {
						addId('Course', r?.courseId);
						addId('Period', r?.periodId);
						addId('User', r?.studentId);
						addId('User', r?.actorId);
					}
				} else if (meta.name === 'InvitationAudit') {
					for (const r of rows as any[]) {
						addId('User', r?.actorId);
						addId('User', r?.ownerId);
					}
				} else if (meta.name === 'BrandingAudit') {
					for (const r of rows as any[]) {
						addId('User', r?.actorId);
					}
				} else if (meta.name === 'StudentCriterionPermission') {
					for (const r of rows as any[]) {
						addId('User', r?.reviserId);
						addId('User', r?.revisedId);
					}
				} else if (meta.name === 'FixedOrderGrant') {
					for (const r of rows as any[]) {
						addId('User', r?.userId);
						addId('Quiz', r?.quizId);
					}
				}

				for (const [ent, idSet] of Object.entries(batchIds)) {
					const p = collectIds(ent, idSet);
					if (p) lookups.push(p);
				}
				if (lookups.length > 0) {
					await Promise.all(lookups);
				}
			}

			for (const row of rows as any[]) {
				const data: Record<string, any> = {};
				const fkRefs: Record<string, SyncFkRef> = {};

				for (const col of meta.columns) {
					if (col.isPrimary) continue;
					const val = row[col.propertyName];
					if (val !== undefined) {
						data[col.propertyName] =
							val instanceof Date ? val.toISOString() : val;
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

				const attachRawRef = (
					colName: string,
					targetEntity: string,
					rawVal: any,
				) => {
					const n = Number(rawVal);
					if (!Number.isFinite(n) || n <= 0) return;
					const su = rawFkMap.get(`${targetEntity}:${n}`);
					if (su) {
						fkRefs[`__raw_${colName}`] = { targetEntity, syncUuid: su };
					}
				};

				if (
					(meta.name === 'Grade' ||
						meta.name === 'ReinforcementGradableItem') &&
					row?.gradableId &&
					row?.gradableType
				) {
					const gType = String(row.gradableType).toLowerCase();
					const targetEnt = gType === 'quiz' ? 'Quiz' : 'Activity';
					attachRawRef('gradableId', targetEnt, row.gradableId);
				} else if (
					meta.name === 'LessonItem' &&
					row?.contentId &&
					row?.contentType
				) {
					const cType = String(row.contentType).toUpperCase();
					const targetEnt =
						cType === 'QUIZ'
							? 'Quiz'
							: cType === 'ACTIVITY'
								? 'Activity'
								: 'Material';
					attachRawRef('contentId', targetEnt, row.contentId);
				} else if (
					meta.name === 'PeriodReportUnlockGrant' ||
					meta.name === 'PeriodReportAudit'
				) {
					attachRawRef('courseId', 'Course', row?.courseId);
					attachRawRef('periodId', 'Period', row?.periodId);
					attachRawRef('studentId', 'User', row?.studentId);
					attachRawRef('actorId', 'User', row?.actorId);
				} else if (meta.name === 'InvitationAudit') {
					attachRawRef('actorId', 'User', row?.actorId);
					attachRawRef('ownerId', 'User', row?.ownerId);
				} else if (meta.name === 'BrandingAudit') {
					attachRawRef('actorId', 'User', row?.actorId);
				} else if (meta.name === 'StudentCriterionPermission') {
					attachRawRef('reviserId', 'User', row?.reviserId);
					attachRawRef('revisedId', 'User', row?.revisedId);
				} else if (meta.name === 'FixedOrderGrant') {
					attachRawRef('userId', 'User', row?.userId);
					attachRawRef('quizId', 'Quiz', row?.quizId);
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

	private parsePathMetadata(relPath: string): {
		instituteId: number | null;
		year: number | null;
		moduleName: string | null;
	} {
		const clean = String(relPath || '')
			.replace(/\\/g, '/')
			.replace(/^\/+/, '');
		const parts = clean.split('/').filter(Boolean);
		let instituteId: number | null = null;
		let idx = 0;
		if (parts[0] && /^inst_\d+$/.test(parts[0])) {
			instituteId = Number(parts[0].replace('inst_', ''));
			idx = 1;
		}
		const seg = parts[idx];
		if (!seg) {
			return { instituteId, year: null, moduleName: null };
		}
		if (/^\d{4}$/.test(seg)) {
			const parsedYear = Number(seg);
			return {
				instituteId,
				year: parsedYear >= 1900 && parsedYear <= 2100 ? parsedYear : null,
				moduleName: parts[idx + 1] || null,
			};
		}
		if (parts.length - idx >= 2) {
			return { instituteId, year: null, moduleName: seg };
		}
		return { instituteId, year: null, moduleName: null };
	}

	private isTransversalProtectedPath(relPath: string): boolean {
		const meta = this.parsePathMetadata(relPath);
		if (meta.year !== null) return false;
		return Boolean(
			meta.moduleName &&
			['branding', 'omr_templates', 'users', 'materials', 'questions'].includes(
				meta.moduleName,
			),
		);
	}

	private isOrphanProtectedPath(relPath: string): boolean {
		const meta = this.parsePathMetadata(relPath);
		if (meta.year !== null) return false;
		return Boolean(
			meta.moduleName &&
			['branding', 'omr_templates'].includes(meta.moduleName),
		);
	}

	/**
	 * Indexa archivos locales de uploads (o uploads/inst_<instituteId>/) en sync_file_manifest calculando su sha256.
	 * Excluye la carpeta `informes/` ya que los boletines oficiales se generan bajo demanda.
	 */
	public async indexLocalUploads(
		instituteId?: number,
	): Promise<SyncFileManifest[]> {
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
		const scanRoot = instituteId
			? join(uploadsDir, `inst_${Number(instituteId)}`)
			: uploadsDir;
		if (!existsSync(scanRoot)) return [];

		const walk = (dir: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) {
					if (entry.name === 'informes') continue;
					walk(full);
				} else if (entry.isFile()) {
					files.push(full);
				}
			}
		};
		walk(scanRoot);

		const existingManifests = await this.fileManifestRepo.find();
		const byRelPath = new Map<string, SyncFileManifest>();
		const bySha = new Map<string, SyncFileManifest>();
		for (const row of existingManifests) {
			if (row.relativePath) byRelPath.set(row.relativePath, row);
			if (row.sha256) bySha.set(row.sha256, row);
		}

		const manifests: SyncFileManifest[] = [];
		for (const fullPath of files) {
			const relPath = relative(uploadsDir, fullPath).replace(/\\/g, '/');
			const pathMeta = this.parsePathMetadata(relPath);
			const stats = statSync(fullPath);
			const cached = byRelPath.get(relPath);
			if (cached && Number(cached.size) === stats.size && cached.sha256) {
				let changed = false;
				if (
					instituteId &&
					!cached.instituteId &&
					relPath.startsWith(`inst_${instituteId}/`)
				) {
					cached.instituteId = instituteId;
					changed = true;
				}
				if (pathMeta.year !== null && cached.year !== pathMeta.year) {
					cached.year = pathMeta.year;
					changed = true;
				}
				if (pathMeta.moduleName && cached.moduleName !== pathMeta.moduleName) {
					cached.moduleName = pathMeta.moduleName;
					changed = true;
				}
				if (changed) {
					await this.fileManifestRepo.save(cached);
				}
				manifests.push(cached);
				continue;
			}

			const buf = readFileSync(fullPath);
			const sha256 = createHash('sha256').update(buf).digest('hex');

			let existing = bySha.get(sha256) || null;
			if (!existing) {
				existing = this.fileManifestRepo.create({
					instituteId: instituteId ?? pathMeta.instituteId ?? null,
					sha256,
					relativePath: relPath,
					filename: basename(fullPath),
					mimeType: relPath.toLowerCase().endsWith('.pdf')
						? 'application/pdf'
						: 'application/octet-stream',
					size: stats.size,
					year: pathMeta.year,
					moduleName: pathMeta.moduleName,
					uploadedToTarget: false,
				});
				existing = await this.fileManifestRepo.save(existing);
				bySha.set(sha256, existing);
				byRelPath.set(relPath, existing);
			} else if (
				(instituteId &&
					!existing.instituteId &&
					relPath.startsWith(`inst_${instituteId}/`)) ||
				(pathMeta.year !== null && existing.year !== pathMeta.year) ||
				(pathMeta.moduleName && existing.moduleName !== pathMeta.moduleName)
			) {
				if (instituteId && !existing.instituteId) {
					existing.instituteId = instituteId;
				}
				if (pathMeta.year !== null) existing.year = pathMeta.year;
				if (pathMeta.moduleName) existing.moduleName = pathMeta.moduleName;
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
			const found = await this.fileManifestRepo.findOne({
				where: { sha256: sha },
			});
			if (
				found &&
				(!instituteId ||
					!found.instituteId ||
					Number(found.instituteId) === Number(instituteId)) &&
				(await this.cloudStorage.exists(found.relativePath))
			) {
				present.push(sha);
			} else {
				missing.push(sha);
			}
		}

		return { missing, present };
	}

	public async getFilesManifest(
		instituteId?: number,
		scope: 'all' | 'my_load' = 'all',
		userSyncUuid?: string,
		authUserId?: number,
	) {
		if (!this.cloudStorage.isGcsEnabled()) {
			await this.indexLocalUploads(instituteId);
		}
		const qb = this.fileManifestRepo
			.createQueryBuilder('m')
			.orderBy('m.id', 'ASC');
		if (instituteId) {
			qb.where('(m.instituteId = :instId OR m.instituteId IS NULL)', {
				instId: Number(instituteId),
			});
		}
		const rows = await qb.getMany();
		let candidates = rows.filter(
			(m) => m.relativePath && !m.relativePath.startsWith('informes/'),
		);

		if (this.cloudStorage.isGcsEnabled() && candidates.length > 0) {
			const verified: SyncFileManifest[] = [];
			let idx = 0;
			const workers = Math.min(15, candidates.length);
			const runCheck = async () => {
				while (idx < candidates.length) {
					const item = candidates[idx++];
					if (!item) continue;
					try {
						if (await this.cloudStorage.exists(item.relativePath)) {
							verified.push(item);
						}
					} catch (_) {}
				}
			};
			await Promise.all(Array.from({ length: workers }, () => runCheck()));
			candidates = verified;
		}

		if (scope === 'my_load') {
			const allowedCorpus = await this.buildUserMediaCorpus(
				instituteId,
				userSyncUuid,
				authUserId,
			);
			candidates = candidates.filter((m) => {
				if (m.relativePath && allowedCorpus.includes(m.relativePath))
					return true;
				if (m.filename && allowedCorpus.includes(m.filename)) return true;
				return false;
			});
		}

		const files = candidates.map((m) => ({
			sha256: m.sha256,
			relativePath: m.relativePath,
			filename: m.filename,
			mimeType: m.mimeType,
			size: Number(m.size) || 0,
		}));
		return { files };
	}

	private async buildUserMediaCorpus(
		instituteId?: number,
		userSyncUuid?: string,
		authUserId?: number,
	): Promise<string> {
		const chunks: string[] = [];
		const pushRowStrings = (row: Record<string, any> | null | undefined) => {
			if (!row) return;
			for (const val of Object.values(row)) {
				if (typeof val === 'string' && val.length > 0) {
					chunks.push(val);
				}
			}
		};

		// 1. Branding institucional (logos, sellos y firmas para reportes PDF)
		if (instituteId) {
			const instRow = await this.dataSource
				.query('SELECT * FROM institute WHERE id = $1', [Number(instituteId)])
				.catch(() =>
					this.dataSource
						.query('SELECT * FROM institute WHERE id = ?', [
							Number(instituteId),
						])
						.catch(() => []),
				);
			if (Array.isArray(instRow)) {
				instRow.forEach((r) => pushRowStrings(r));
			}
		}

		// 2. Resolver usuario destino
		let targetUser: any = null;
		const userRepo = this.dataSource.getRepository('User');
		if (userSyncUuid) {
			targetUser = await userRepo
				.createQueryBuilder('u')
				.where('u.syncUuid = :su', { su: userSyncUuid })
				.getOne()
				.catch(() => null);
		}
		if (!targetUser && authUserId && authUserId > 0) {
			targetUser = await userRepo
				.createQueryBuilder('u')
				.where('u.id = :uid', { uid: authUserId })
				.getOne()
				.catch(() => null);
		}
		if (!targetUser) {
			return chunks.join('\n');
		}

		const userId = Number(targetUser.id);
		const userRol = String(targetUser.rol || '').toLowerCase();

		// 3. Determinar lecciones de la carga académica del docente (o cursos del estudiante)
		const lessonIdSet = new Set<number>();
		try {
			const catRows = await this.dataSource
				.getRepository('CourseAreaTeacher')
				.createQueryBuilder('cat')
				.leftJoinAndSelect('cat.course', 'course')
				.leftJoinAndSelect('cat.area', 'area')
				.where('cat.teacherId = :uid', { uid: userId })
				.getMany();

			const pairs = catRows
				.filter((r: any) => r.course?.id && r.area?.id)
				.map((r: any) => ({
					courseId: Number(r.course.id),
					areaId: Number(r.area.id),
				}));

			if (pairs.length > 0) {
				const lqb = this.dataSource
					.getRepository('Lesson')
					.createQueryBuilder('l')
					.select(['l.id']);
				const conds = pairs.map(
					(_p, idx) => `(l.courseId = :cid${idx} AND l.areaId = :aid${idx})`,
				);
				const paramsObj: Record<string, number> = {};
				pairs.forEach((p, idx) => {
					paramsObj[`cid${idx}`] = p.courseId;
					paramsObj[`aid${idx}`] = p.areaId;
				});
				lqb.where(`(${conds.join(' OR ')})`, paramsObj);
				const assignedLessons = await lqb.getMany();
				assignedLessons.forEach((l: any) => lessonIdSet.add(Number(l.id)));
			}

			// Lecciones donde es autor directo
			const ownLessons = await this.dataSource
				.getRepository('Lesson')
				.createQueryBuilder('l')
				.select(['l.id'])
				.where('l.authorId = :uid', { uid: userId })
				.getMany();
			ownLessons.forEach((l: any) => lessonIdSet.add(Number(l.id)));

			// Si es estudiante, incluir lecciones de sus cursos matriculados
			if (userRol === 'student') {
				const utcRows = await this.dataSource
					.getRepository('UserToCourse')
					.createQueryBuilder('utc')
					.leftJoinAndSelect('utc.course', 'course')
					.where('utc.userId = :uid', { uid: userId })
					.getMany();
				const courseIds = utcRows
					.map((r: any) => Number(r.course?.id))
					.filter((id) => Number.isFinite(id) && id > 0);
				if (courseIds.length > 0) {
					const studentLessons = await this.dataSource
						.getRepository('Lesson')
						.createQueryBuilder('l')
						.select(['l.id'])
						.where('l.courseId IN (:...cids)', { cids: courseIds })
						.getMany();
					studentLessons.forEach((l: any) => lessonIdSet.add(Number(l.id)));
				}
			}
		} catch (_) {}

		const lessonIds = Array.from(lessonIdSet);
		if (lessonIds.length === 0) {
			return chunks.join('\n');
		}

		// 4. Recolectar referencias multimedia de esas lecciones
		try {
			const materials = await this.dataSource
				.getRepository('Material')
				.createQueryBuilder('m')
				.where('m.lessonId IN (:...lids)', { lids: lessonIds })
				.getMany();
			materials.forEach((m: any) => pushRowStrings(m));
		} catch (_) {}

		try {
			const lessonItems = await this.dataSource
				.getRepository('LessonItem')
				.createQueryBuilder('li')
				.where('li.lessonId IN (:...lids)', { lids: lessonIds })
				.getMany();
			lessonItems.forEach((li: any) => pushRowStrings(li));
		} catch (_) {}

		try {
			const activities = await this.dataSource
				.getRepository('Activity')
				.createQueryBuilder('a')
				.where('a.lessonId IN (:...lids)', { lids: lessonIds })
				.getMany();
			activities.forEach((a: any) => pushRowStrings(a));
			const activityIds = activities
				.map((a: any) => Number(a.id))
				.filter((id) => id > 0);
			if (activityIds.length > 0) {
				const evQb = this.dataSource
					.getRepository('ActivityEvidence')
					.createQueryBuilder('ae')
					.where('ae.activityId IN (:...aids)', { aids: activityIds });
				if (userRol === 'student') {
					evQb.andWhere('ae.studentId = :uid', { uid: userId });
				}
				const evidences = await evQb.getMany();
				evidences.forEach((ev: any) => pushRowStrings(ev));
			}
		} catch (_) {}

		try {
			const quizzes = await this.dataSource
				.getRepository('Quiz')
				.createQueryBuilder('q')
				.where('q.lessonId IN (:...lids)', { lids: lessonIds })
				.getMany();
			quizzes.forEach((q: any) => pushRowStrings(q));
			const quizIds = quizzes
				.map((q: any) => Number(q.id))
				.filter((id) => id > 0);
			if (quizIds.length > 0) {
				const scans = await this.dataSource
					.getRepository('QuizScan')
					.createQueryBuilder('qs')
					.where('qs.quizId IN (:...qids)', { qids: quizIds })
					.getMany();
				scans.forEach((qs: any) => pushRowStrings(qs));

				const questions = await this.dataSource
					.getRepository('Question')
					.createQueryBuilder('qu')
					.where('qu.quizId IN (:...qids)', { qids: quizIds })
					.getMany();
				questions.forEach((qu: any) => pushRowStrings(qu));
			}
		} catch (_) {}

		return chunks.join('\n');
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
		if (
			expectedSha256 &&
			expectedSha256.toLowerCase() !== actualSha.toLowerCase()
		) {
			throw new BadRequestException('El hash sha256 del archivo no coincide');
		}

		let safeRel = normalize(
			relativePath || file.originalname || `${actualSha}.bin`,
		)
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/');

		if (instituteId) {
			await this.subscriptionsService.assertStorageQuotaForFile(
				Number(instituteId),
				file.size || file.buffer.length,
			);
			const instFolder = `inst_${Number(instituteId)}`;
			safeRel = safeRel.replace(/^inst_\d+\//, '');
			safeRel = `${instFolder}/${safeRel}`;
		}

		await this.cloudStorage.uploadBuffer(
			safeRel,
			file.buffer,
			file.mimetype || 'application/octet-stream',
		);

		const pathMeta = this.parsePathMetadata(safeRel);
		let manifest = await this.fileManifestRepo.findOne({
			where: { sha256: actualSha },
		});
		if (!manifest) {
			manifest = this.fileManifestRepo.create({
				instituteId: instituteId ?? pathMeta.instituteId ?? null,
				sha256: actualSha,
				relativePath: safeRel,
				filename: basename(safeRel),
				mimeType: file.mimetype || 'application/octet-stream',
				size: file.size || file.buffer.length,
				year: pathMeta.year,
				moduleName: pathMeta.moduleName,
				uploadedToTarget: true,
			});
		} else {
			if (instituteId && !manifest.instituteId)
				manifest.instituteId = instituteId;
			manifest.relativePath = safeRel;
			manifest.size = file.size || file.buffer.length;
			if (pathMeta.year !== null) manifest.year = pathMeta.year;
			if (pathMeta.moduleName) manifest.moduleName = pathMeta.moduleName;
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
			throw new NotFoundException(
				'Archivo físico no encontrado en almacenamiento',
			);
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
		remoteAuthToken?: string;
		instituteId?: number;
		cursor?: string;
		since?: string;
		cutoff?: string;
		batchSize?: number;
		mediaScope?: 'all' | 'my_load';
		userSyncUuid?: string;
		onProgress?: (done: number, total: number, currentName?: string) => void;
		shouldCancel?: () => boolean;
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

		const headers = await this.buildRemoteSyncHeaders({
			instituteId: params.instituteId,
			targetType: params.targetType,
			authHeader: params.authHeader,
			remoteAuthToken: params.remoteAuthToken,
			userSyncUuid: params.userSyncUuid,
		});

		const safeLimit = Math.min(
			Math.max(Number(params.batchSize) || 250, 50),
			2000,
		);

		if (params.step === 'push') {
			if (!state.lastPushAt && !params.since && !params.cursor) {
				const pendingOutboxCount = await this.outboxRepo.count({
					where: { syncedAt: IsNull() },
				});
				if (pendingOutboxCount === 0) {
					const anyPulled = await this.stateRepo
						.createQueryBuilder('s')
						.where('s.lastPullAt IS NOT NULL')
						.getCount();
					if (anyPulled > 0) {
						const now = new Date();
						state.lastPushAt = now;
						await this.stateRepo.save(state);
						return {
							step: 'push',
							pushed: 0,
							totalToPush: 0,
							hasMore: false,
							nextCursor: null,
							since: now.toISOString(),
							cutoff: now.toISOString(),
							serverTime: now.toISOString(),
							remaining: 0,
							remote: null,
						};
					}
				}
			}

			const since =
				params.since ||
				(state.lastPushAt
					? state.lastPushAt.toISOString()
					: new Date(0).toISOString());
			const pushCutoff = params.cutoff || new Date().toISOString();
			const totalToPush = !params.cursor
				? await this.countPendingChanges(since, params.instituteId)
				: undefined;
			const batch = await this.pullChanges(
				since,
				safeLimit,
				params.instituteId,
				params.cursor || undefined,
			);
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
					await this.throwRemoteSyncError(resp, 'Error en push remoto');
				}
				lastRemoteResult = await resp.json();
			}

			const hasMore = Boolean(batch.hasMore && batch.nextCursor);
			const remoteSkipped = Number(lastRemoteResult?.skipped || 0);
			if (!hasMore && remoteSkipped === 0) {
				const cutoffDate = new Date(pushCutoff);
				state.lastPushAt = cutoffDate;
				await this.stateRepo.save(state);

				// Marcar outbox local como sincronizado solo hasta el corte inicial del push
				await this.outboxRepo
					.update(
						{
							syncedAt: IsNull(),
							createdAt: LessThanOrEqual(cutoffDate),
						},
						{ syncedAt: cutoffDate },
					)
					.catch(() => null);
			} else if (!hasMore && remoteSkipped > 0) {
				this.logger.warn(
					`[SyncService] Push completado con ${remoteSkipped} registro(s) omitido(s); se mantiene lastPushAt para reintentar.`,
				);
			}

			const remaining = await this.outboxRepo.count({
				where: { syncedAt: IsNull() },
			});
			return {
				step: 'push',
				pushed: items.length,
				...(totalToPush !== undefined ? { totalToPush } : {}),
				hasMore,
				nextCursor: batch.nextCursor || null,
				since,
				cutoff: pushCutoff,
				serverTime: batch.serverTime || null,
				remaining,
				remote: lastRemoteResult,
			};
		}

		if (params.step === 'pull') {
			const since =
				params.since ||
				(state.lastPullAt
					? state.lastPullAt.toISOString()
					: new Date(0).toISOString());
			const cursorParam = params.cursor
				? `&cursor=${encodeURIComponent(params.cursor)}`
				: '';
			const resp = await fetch(
				`${baseUrl}/api/sync/pull?since=${encodeURIComponent(since)}&limit=${safeLimit}${cursorParam}`,
				{ headers },
			);
			if (!resp.ok) {
				await this.throwRemoteSyncError(resp, 'Error en pull remoto');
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
				await this.throwRemoteSyncError(
					checkResp,
					'Error verificando archivos remotos',
				);
			}
			const { missing } = await checkResp.json();
			const missingSet = new Set<string>(missing || []);
			const toUpload: SyncFileManifest[] = [];

			for (const manifest of manifests) {
				if (!missingSet.has(manifest.sha256)) {
					if (!manifest.uploadedToTarget) {
						manifest.uploadedToTarget = true;
						await this.fileManifestRepo.save(manifest);
					}
					continue;
				}
				if (existsSync(join(getUploadsDir(), manifest.relativePath))) {
					toUpload.push(manifest);
				}
			}

			let uploaded = 0;
			let processed = 0;
			let lastUploadErrorStatus: number | null = null;
			const totalToUpload = toUpload.length;
			params.onProgress?.(0, totalToUpload);

			if (totalToUpload > 0) {
				let nextIdx = 0;
				const workerCount = Math.min(3, totalToUpload);
				const runWorker = async () => {
					while (nextIdx < totalToUpload) {
						if (params.shouldCancel?.()) return;
						const manifest = toUpload[nextIdx++];
						if (!manifest) continue;
						try {
							const fullPath = join(getUploadsDir(), manifest.relativePath);
							const buf = readFileSync(fullPath);
							const form = new FormData();
							form.append(
								'file',
								new Blob([buf]),
								manifest.filename || 'file.bin',
							);
							form.append('sha256', manifest.sha256);
							form.append('relativePath', manifest.relativePath);

							const uploadHeaders = await this.buildRemoteSyncHeaders({
								instituteId: params.instituteId,
								targetType: params.targetType,
								authHeader: params.authHeader,
								remoteAuthToken: params.remoteAuthToken,
								userSyncUuid: params.userSyncUuid,
								contentType: null,
							});

							const upResp = await fetch(`${baseUrl}/api/sync/files/upload`, {
								method: 'POST',
								headers: uploadHeaders,
								body: form,
							});
							if (upResp.ok) {
								manifest.uploadedToTarget = true;
								await this.fileManifestRepo.save(manifest);
								uploaded++;
							} else {
								lastUploadErrorStatus = upResp.status;
							}
						} catch (_) {
							// Continuar con el siguiente archivo
						} finally {
							processed++;
							params.onProgress?.(processed, totalToUpload, manifest.filename);
						}
					}
				};
				await Promise.all(
					Array.from({ length: workerCount }, () => runWorker()),
				);
				if (uploaded === 0 && lastUploadErrorStatus) {
					throw new BadRequestException(
						`Error subiendo archivos al servidor (${lastUploadErrorStatus})`,
					);
				}
			}

			return { step: 'upload_files', uploaded, total: totalToUpload };
		}

		if (params.step === 'download_files') {
			const localManifests = await this.indexLocalUploads(params.instituteId);
			const localHashes = new Set(localManifests.map((m) => m.sha256));
			let downloaded = 0;

			const effectiveScope: 'all' | 'my_load' =
				params.mediaScope ||
				(this.networkDiscovery.getNodeRole() === 'lan_server'
					? 'all'
					: 'my_load');
			const scopeParams = new URLSearchParams({ scope: effectiveScope });
			if (params.userSyncUuid) {
				scopeParams.set('userSyncUuid', params.userSyncUuid);
			}

			const manifestResp = await fetch(
				`${baseUrl}/api/sync/files/manifest?${scopeParams.toString()}`,
				{ headers },
			).catch(() => null);

			if (manifestResp && !manifestResp.ok && manifestResp.status !== 404) {
				await this.throwRemoteSyncError(
					manifestResp,
					'Error consultando lista de archivos',
				);
			}
			if (!manifestResp) {
				throw new BadRequestException(
					'No se pudo conectar para consultar la lista de archivos',
				);
			}

			if (manifestResp.ok) {
				const manifestData: any = await manifestResp.json();
				const remoteFiles: Array<{
					sha256: string;
					relativePath: string;
					filename?: string;
					mimeType?: string;
					size?: number;
				}> = Array.isArray(manifestData?.files) ? manifestData.files : [];

				const toDownload = remoteFiles.filter((item) => {
					if (!item?.sha256 || !item?.relativePath) return false;
					const safeRel = normalize(item.relativePath)
						.replace(/^(\.\.(\/|\\|$))+/, '')
						.replace(/\\/g, '/');
					if (!safeRel || safeRel.startsWith('informes/')) return false;
					const localPath = join(getUploadsDir(), safeRel);
					if (existsSync(localPath)) return false;
					if (localHashes.has(item.sha256) && existsSync(localPath))
						return false;
					return true;
				});

				const totalToDownload = toDownload.length;
				let processed = 0;
				let rateOrAuthError: number | null = null;
				const downloadedHashes: string[] = [];
				params.onProgress?.(0, totalToDownload);

				if (totalToDownload > 0) {
					let nextIdx = 0;
					const workerCount = Math.min(3, totalToDownload);
					const runWorker = async () => {
						while (nextIdx < totalToDownload) {
							if (params.shouldCancel?.() || rateOrAuthError) return;
							const item = toDownload[nextIdx++];
							if (!item) continue;
							const safeRel = normalize(item.relativePath)
								.replace(/^(\.\.(\/|\\|$))+/, '')
								.replace(/\\/g, '/');
							const localPath = join(getUploadsDir(), safeRel);
							try {
								const downloadHeaders = await this.buildRemoteSyncHeaders({
									instituteId: params.instituteId,
									targetType: params.targetType,
									authHeader: params.authHeader,
									remoteAuthToken: params.remoteAuthToken,
									userSyncUuid: params.userSyncUuid,
									contentType: null,
								});
								const fileResp = await fetch(
									`${baseUrl}/api/sync/files/${encodeURIComponent(item.sha256)}`,
									{
										headers: downloadHeaders,
									},
								).catch(() => null);

								if (
									fileResp &&
									(fileResp.status === 401 || fileResp.status === 429)
								) {
									rateOrAuthError = fileResp.status;
									return;
								}

								if (fileResp && fileResp.ok) {
									const arrayBuf = await fileResp.arrayBuffer();
									const dir = dirname(localPath);
									if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
									writeFileSync(localPath, Buffer.from(arrayBuf));
									downloadedHashes.push(item.sha256);
									downloaded++;
								}
							} catch (_) {
								// Continuar con el siguiente archivo
							} finally {
								processed++;
								params.onProgress?.(
									processed,
									totalToDownload,
									item.filename || safeRel,
								);
							}
						}
					};
					await Promise.all(
						Array.from({ length: workerCount }, () => runWorker()),
					);
				}

				if (rateOrAuthError) {
					throw new BadRequestException(
						`Error descargando archivos (${rateOrAuthError})`,
					);
				}

				await this.indexLocalUploads(params.instituteId);
				if (downloadedHashes.length > 0) {
					for (let hOff = 0; hOff < downloadedHashes.length; hOff += 200) {
						const hSlice = downloadedHashes.slice(hOff, hOff + 200);
						await this.fileManifestRepo
							.createQueryBuilder()
							.update(SyncFileManifest)
							.set({ uploadedToTarget: true })
							.where('sha256 IN (:...hashes)', { hashes: hSlice })
							.execute()
							.catch(() => null);
					}
				}
				return { step: 'download_files', downloaded, total: totalToDownload };
			}

			// Respaldo legacy si el servidor remoto aún no expone /api/sync/files/manifest
			const evQb = this.dataSource
				.getRepository('ActivityEvidence')
				.createQueryBuilder('ae')
				.select(['ae.pdfUrl', 'ae.filename'])
				.where('ae.pdfUrl IS NOT NULL');
			if (params.instituteId) {
				evQb.andWhere('ae.instituteId = :instId', {
					instId: params.instituteId,
				});
			}
			const evidences = await evQb.getMany().catch(() => []);

			for (const ev of evidences) {
				const rawUrl: string = ev.pdfUrl || '';
				const rel = rawUrl
					.replace(/^\/?files\/uploads\//, '')
					.replace(/^\/+/, '');
				if (!rel) continue;
				const localPath = join(getUploadsDir(), rel);
				if (existsSync(localPath)) continue;

				const fallbackHeaders = await this.buildRemoteSyncHeaders({
					instituteId: params.instituteId,
					targetType: params.targetType,
					authHeader: params.authHeader,
					remoteAuthToken: params.remoteAuthToken,
					userSyncUuid: params.userSyncUuid,
					contentType: null,
				});
				const fileResp = await fetch(
					`${baseUrl}/files/uploads/${encodeURI(rel)}`,
					{
						headers: fallbackHeaders,
					},
				).catch(() => null);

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

		throw new BadRequestException(
			`Paso de sincronización desconocido: ${params.step}`,
		);
	}

	/**
	 * Detecta y elimina archivos huérfanos en el almacenamiento de la institución
	 * (local o GCS) que no estén referenciados por ningún registro activo en la BD.
	 */
	public async cleanupOrphanFiles(dryRun = false, instituteId?: number) {
		const relPrefix = instituteId ? `inst_${Number(instituteId)}` : '';
		const candidateObjects = await this.cloudStorage.listObjects(relPrefix);

		if (candidateObjects.length === 0) {
			return {
				dryRun,
				orphanCount: 0,
				deletedCount: 0,
				freedBytes: 0,
				freedMB: 0,
				sample: [],
			};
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
			const textCols = this.getFileReferenceColumns(meta);
			if (textCols.length === 0) continue;

			const hasDeletedAt = meta.columns.some(
				(c) => c.propertyName === 'deletedAt',
			);
			const selectList = textCols.map((c) => quote(c.databaseName)).join(', ');
			const whereClause = hasDeletedAt
				? ` WHERE ${quote('deletedAt')} IS NULL`
				: '';
			const rows: Array<Record<string, any>> = await this.dataSource
				.query(
					`SELECT ${selectList} FROM ${quote(meta.tableName)}${whereClause}`,
				)
				.catch(() => []);

			for (const row of rows) {
				for (const val of Object.values(row)) {
					if (typeof val === 'string' && val.length > 0) {
						corpus += '\n' + val;
					}
				}
			}
		}

		const orphans = candidateObjects.filter(
			(obj) =>
				!this.isOrphanProtectedPath(obj.relativePath) &&
				!corpus.includes(obj.filename),
		);
		const totalBytes = orphans.reduce((sum, o) => sum + o.size, 0);

		let deletedCount = 0;
		let freedBytes = 0;
		if (!dryRun) {
			for (const orphan of orphans) {
				try {
					await this.cloudStorage.deleteObject(orphan.relativePath);
					await this.fileManifestRepo
						.delete({ relativePath: orphan.relativePath })
						.catch(() => null);
					deletedCount++;
					freedBytes += orphan.size;
				} catch (_) {}
			}
		} else {
			freedBytes = totalBytes;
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

	private getFileReferenceColumns(meta: EntityMetadata) {
		return meta.columns.filter((c) => {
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
	}

	private appendRowValuesToCorpus(rows: Array<Record<string, any>>): string {
		let chunk = '';
		for (const row of rows) {
			for (const val of Object.values(row)) {
				if (typeof val === 'string' && val.length > 0) {
					chunk += '\n' + val;
				} else if (val && typeof val === 'object') {
					try {
						chunk += '\n' + JSON.stringify(val);
					} catch (_) {}
				}
			}
		}
		return chunk;
	}

	private applyOtherYearsFilter(
		qb: SelectQueryBuilder<any>,
		meta: EntityMetadata,
		year: number,
	): boolean {
		if (meta.columns.some((c) => c.propertyName === 'year')) {
			qb.andWhere('(e.year IS NULL OR e.year <> :syncYear)', {
				syncYear: year,
			});
			return true;
		}

		const chain = SyncService.YEAR_PATH_MAP[meta.name];
		if (chain && chain.length > 0) {
			let currentMeta: EntityMetadata | undefined = meta;
			for (const relName of chain) {
				const rel = currentMeta?.relations.find(
					(r) => r.propertyName === relName,
				);
				if (!rel) return false;
				currentMeta = rel.inverseEntityMetadata;
			}
			let alias = 'e';
			chain.forEach((relName, idx) => {
				const nextAlias = `_oy${idx}`;
				qb.innerJoin(`${alias}.${relName}`, nextAlias);
				alias = nextAlias;
			});
			qb.andWhere(`(${alias}.year IS NULL OR ${alias}.year <> :syncYear)`, {
				syncYear: year,
			});
			return true;
		}

		const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
		const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

		if (meta.name === 'ObservationDescargo') {
			qb.innerJoin('e.observacion', '_obsOtherYear').andWhere(
				'(_obsOtherYear.createdAt < :yearStart OR _obsOtherYear.createdAt > :yearEnd)',
				{ yearStart, yearEnd },
			);
			return true;
		}

		if (meta.columns.some((c) => c.propertyName === 'createdAt')) {
			qb.andWhere('(e.createdAt < :yearStart OR e.createdAt > :yearEnd)', {
				yearStart,
				yearEnd,
			});
			return true;
		}

		return false;
	}

	/**
	 * Plan 32: Elimina exclusivamente archivos binarios asociados a un año lectivo
	 * específico (local o en la nube), protegiendo archivos de branding, fotos de
	 * usuarios y cualquier archivo referenciado también en otros años.
	 * No modifica filas de BD ni registra eventos en sync_outbox.
	 */
	public async cleanupFilesByYear(params: {
		year: number;
		dryRun?: boolean;
		instituteId?: number;
	}) {
		const year = Number(params?.year);
		if (!Number.isInteger(year) || year < 1900 || year > 2100) {
			throw new BadRequestException('Año inválido para limpieza de archivos');
		}
		const dryRun = Boolean(params?.dryRun);
		const instituteId = params?.instituteId;
		const relPrefix = instituteId ? `inst_${Number(instituteId)}` : '';

		const existingObjects = await this.cloudStorage.listObjects(relPrefix);
		if (existingObjects.length === 0) {
			return {
				dryRun,
				year,
				fileCount: 0,
				deletedCount: 0,
				totalBytes: 0,
				totalMB: 0,
				freedBytes: 0,
				freedMB: 0,
				sample: [],
			};
		}

		let yearCorpus = '';
		let protectedCorpus = '';

		for (const meta of this.dataSource.entityMetadatas) {
			if (
				meta.tableName === 'sync_outbox' ||
				meta.tableName === 'sync_state' ||
				meta.tableName === 'sync_file_manifest'
			) {
				continue;
			}

			const textCols = this.getFileReferenceColumns(meta);
			if (textCols.length === 0) continue;

			const repo = this.dataSource.getRepository(meta.target);
			const selectCols = textCols.map((c) => `e.${c.propertyName}`);
			const hasDeletedAt = meta.columns.some(
				(c) => c.propertyName === 'deletedAt',
			);

			// 1. Entidades base/transversales (institutes, users, etc.): siempre protegidas
			if (SYNC_BASE_ENTITIES.has(meta.name)) {
				const qbProt = repo.createQueryBuilder('e').select(selectCols);
				if (hasDeletedAt) qbProt.andWhere('e.deletedAt IS NULL');
				if (this.applyInstituteFilter(qbProt, meta, instituteId)) {
					const rows = await qbProt.getMany().catch(() => []);
					protectedCorpus += this.appendRowValuesToCorpus(rows);
				}
				continue;
			}

			// 2. Registros del año objetivo -> candidatos a limpieza
			const qbYear = repo.createQueryBuilder('e').select(selectCols);
			if (hasDeletedAt) qbYear.andWhere('e.deletedAt IS NULL');
			if (
				this.applyInstituteFilter(qbYear, meta, instituteId) &&
				this.applyYearFilter(qbYear, meta, year, false)
			) {
				const rows = await qbYear.getMany().catch(() => []);
				yearCorpus += this.appendRowValuesToCorpus(rows);
			}

			// 3. Registros de otros años -> protegidos si comparten el mismo archivo
			const qbOther = repo.createQueryBuilder('e').select(selectCols);
			if (hasDeletedAt) qbOther.andWhere('e.deletedAt IS NULL');
			if (
				this.applyInstituteFilter(qbOther, meta, instituteId) &&
				this.applyOtherYearsFilter(qbOther, meta, year)
			) {
				const otherRows = await qbOther.getMany().catch(() => []);
				protectedCorpus += this.appendRowValuesToCorpus(otherRows);
			}
		}

		const candidates = existingObjects.filter((obj) => {
			if (this.isTransversalProtectedPath(obj.relativePath)) {
				return false;
			}
			const pathMeta = this.parsePathMetadata(obj.relativePath);
			if (pathMeta.year !== null && pathMeta.year !== year) {
				return false;
			}
			return (
				yearCorpus.includes(obj.filename) &&
				!protectedCorpus.includes(obj.filename)
			);
		});
		const totalBytes = candidates.reduce((sum, c) => sum + c.size, 0);
		const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;

		let deletedCount = 0;
		let freedBytes = 0;
		if (!dryRun) {
			for (const item of candidates) {
				try {
					await this.cloudStorage.deleteObject(item.relativePath);
					await this.fileManifestRepo
						.delete({ relativePath: item.relativePath })
						.catch(() => null);
					deletedCount++;
					freedBytes += item.size;
				} catch (_) {}
			}
		}

		return {
			dryRun,
			year,
			fileCount: candidates.length,
			deletedCount,
			totalBytes,
			totalMB,
			freedBytes,
			freedMB: dryRun
				? 0
				: Math.round((freedBytes / (1024 * 1024)) * 100) / 100,
			sample: candidates.slice(0, 20).map((c) => c.filename),
		};
	}

	public getClientSyncProgress(): ClientSyncJobState {
		return { ...this.clientJob };
	}

	public cancelClientSyncJob(): ClientSyncJobState {
		if (this.clientJob.isSyncing) {
			this.clientJob.cancelRequested = true;
			this.clientJob.stepMessage =
				'Pausando sincronización al terminar el lote actual...';
		}
		return { ...this.clientJob };
	}

	public startClientSyncJob(params: {
		targetUrl: string;
		targetType: 'lan' | 'cloud';
		direction?: 'both' | 'upload' | 'download';
		includeFiles?: boolean;
		includeDatabase?: boolean;
		year?: number;
		includeBase?: boolean;
		mediaScope?: 'all' | 'my_load';
		userSyncUuid?: string;
		authHeader?: string;
		remoteAuthToken?: string;
		instituteId?: number;
	}) {
		const baseUrl = String(params.targetUrl || '').replace(/\/+$/, '');
		if (!baseUrl) {
			throw new BadRequestException('targetUrl es requerido');
		}
		if (this.clientJob.isSyncing) {
			return { alreadyRunning: true, ...this.clientJob };
		}

		this.clientJob = {
			isSyncing: true,
			cancelRequested: false,
			progress: 5,
			currentStep: 'starting',
			stepMessage: 'Iniciando sincronización en segundo plano...',
			errorMessage: '',
			startedAt: new Date().toISOString(),
			finishedAt: null,
			lastSyncAt: this.clientJob.lastSyncAt,
			results: {},
		};

		void this.runClientSyncJobInternal({
			...params,
			targetUrl: baseUrl,
		});

		return { started: true, ...this.clientJob };
	}

	private async runClientSyncJobInternal(params: {
		targetUrl: string;
		targetType: 'lan' | 'cloud';
		direction?: 'both' | 'upload' | 'download';
		includeFiles?: boolean;
		includeDatabase?: boolean;
		year?: number;
		includeBase?: boolean;
		mediaScope?: 'all' | 'my_load';
		userSyncUuid?: string;
		authHeader?: string;
		remoteAuthToken?: string;
		instituteId?: number;
	}) {
		const direction = params.direction || 'both';
		const includeFiles = params.includeFiles !== false;
		const includeDatabase = params.includeDatabase !== false;

		const steps: Array<{
			key: 'push' | 'pull' | 'upload_files' | 'download_files';
			label: string;
		}> = [];
		// Subir primero (push) para proteger cambios locales recientes antes del pull
		if (includeDatabase) {
			if (direction === 'upload' || direction === 'both') {
				steps.push({ key: 'push', label: 'Enviando tus notas y registros...' });
			}
			if (direction === 'download' || direction === 'both') {
				steps.push({
					key: 'pull',
					label: 'Descargando notas y registros nuevos...',
				});
			}
		}
		if (includeFiles) {
			if (direction === 'upload' || direction === 'both') {
				steps.push({
					key: 'upload_files',
					label: 'Subiendo fotos y documentos adjuntos...',
				});
			}
			if (direction === 'download' || direction === 'both') {
				steps.push({
					key: 'download_files',
					label: 'Descargando fotos y documentos...',
				});
			}
		}

		const totalSteps = Math.max(steps.length, 1);

		try {
			for (let i = 0; i < steps.length; i++) {
				if (this.clientJob.cancelRequested) {
					this.clientJob.currentStep = 'cancelled';
					this.clientJob.stepMessage = 'Sincronización pausada por el usuario.';
					this.clientJob.finishedAt = new Date().toISOString();
					this.clientJob.isSyncing = false;
					return;
				}

				const s = steps[i];
				this.clientJob.currentStep = s.key;
				this.clientJob.stepMessage = s.label;

				if (s.key === 'pull') {
					const baseUrl = String(params.targetUrl || '').replace(/\/+$/, '');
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

					const pullHeaders = await this.buildRemoteSyncHeaders({
						instituteId: params.instituteId,
						targetType: params.targetType,
						authHeader: params.authHeader,
						remoteAuthToken: params.remoteAuthToken,
						userSyncUuid: params.userSyncUuid,
					});

					const requestedYear =
						params.year && Number.isFinite(Number(params.year))
							? Number(params.year)
							: undefined;
					const isFirstSync = !state.lastPullAt;
					const isHistoricalYearSync = Boolean(requestedYear);
					const effectiveYear =
						requestedYear ??
						(isFirstSync ? new Date().getFullYear() : undefined);
					const includeBase =
						params.includeBase ?? (isHistoricalYearSync ? false : true);

					const since = isHistoricalYearSync
						? new Date(0).toISOString()
						: state.lastPullAt
							? state.lastPullAt.toISOString()
							: new Date(0).toISOString();

					const fetchPage = async (limit: number, pageCursor?: string) => {
						const cursorParam = pageCursor
							? `&cursor=${encodeURIComponent(pageCursor)}`
							: '';
						const yearParam = effectiveYear
							? `&year=${encodeURIComponent(String(effectiveYear))}&includeBase=${includeBase ? 'true' : 'false'}`
							: '';
						const resp = await fetch(
							`${baseUrl}/api/sync/pull?since=${encodeURIComponent(since)}&limit=${limit}${cursorParam}${yearParam}`,
							{ headers: pullHeaders },
						);
						if (!resp.ok) {
							await this.throwRemoteSyncError(resp, 'Error en pull remoto');
						}
						return resp.json();
					};

					const useLargeInitialBatches = isFirstSync || isHistoricalYearSync;
					let batchSize = useLargeInitialBatches ? 1500 : 600;
					const maxBatchSize = useLargeInitialBatches ? 3000 : 1500;
					let batchCount = 0;
					let totalMoved = 0;
					let nextPagePromise: Promise<any> | null = fetchPage(
						batchSize,
						undefined,
					);

					while (nextPagePromise && batchCount < 10000) {
						if (this.clientJob.cancelRequested) {
							this.clientJob.currentStep = 'cancelled';
							this.clientJob.stepMessage =
								'Sincronización pausada por el usuario.';
							this.clientJob.finishedAt = new Date().toISOString();
							this.clientJob.isSyncing = false;
							return;
						}

						batchCount++;
						const t0 = Date.now();
						const data: any = await nextPagePromise;
						const fetchElapsed = Date.now() - t0;

						if (fetchElapsed < 2500) {
							batchSize = Math.min(maxBatchSize, Math.round(batchSize * 1.4));
						} else if (fetchElapsed > 5500) {
							batchSize = Math.max(150, Math.round(batchSize * 0.65));
						}

						const hasMore = Boolean(data?.hasMore && data?.nextCursor);
						// Pipelining: iniciar la descarga de la siguiente página mientras SQLite guarda la actual
						nextPagePromise =
							hasMore && !this.clientJob.cancelRequested
								? fetchPage(batchSize, data.nextCursor)
								: null;

						const items: SyncItemPayload[] = data?.items || [];
						if (items.length > 0) {
							await this.applyRemoteBatch(
								{ deviceId: 'remote', items },
								params.instituteId,
							);
						}

						if (!hasMore && data?.serverTime && !isHistoricalYearSync) {
							state.lastPullAt = new Date(data.serverTime);
							await this.stateRepo.save(state);
						}

						totalMoved += items.length;
						if (totalMoved > 0) {
							this.clientJob.stepMessage = `${s.label} (${totalMoved.toLocaleString()} descargados)`;
						}

						const stepStart = Math.round((i / totalSteps) * 100);
						const stepEnd = Math.round(((i + 1) / totalSteps) * 100);
						if (hasMore) {
							const span = Math.max(stepEnd - stepStart - 1, 1);
							this.clientJob.progress = Math.min(
								stepEnd - 2,
								stepStart + Math.floor((batchCount / (batchCount + 8)) * span),
							);
						} else {
							this.clientJob.progress = stepEnd;
						}

						this.clientJob.results.pull = {
							step: 'pull',
							pulled: items.length,
							hasMore,
							totalMoved,
							lastPullAt: state.lastPullAt,
						};

						await new Promise((resolve) => setTimeout(resolve, 10));
					}
				} else if (s.key === 'push') {
					let cursor: string | undefined = undefined;
					let since: string | undefined = undefined;
					let cutoff: string | undefined = undefined;
					let hasMore = true;
					let batchCount = 0;
					let totalMoved = 0;
					let stepTotal = 0;
					let batchSize = 150;
					const maxBatchSize = 400;

					while (hasMore && batchCount < 10000) {
						if (this.clientJob.cancelRequested) {
							this.clientJob.currentStep = 'cancelled';
							this.clientJob.stepMessage =
								'Sincronización pausada por el usuario.';
							this.clientJob.finishedAt = new Date().toISOString();
							this.clientJob.isSyncing = false;
							return;
						}

						batchCount++;
						const t0 = Date.now();
						const data: any = await this.executeClientSyncStep({
							step: s.key,
							targetUrl: params.targetUrl,
							targetType: params.targetType,
							authHeader: params.authHeader,
							remoteAuthToken: params.remoteAuthToken,
							instituteId: params.instituteId,
							userSyncUuid: params.userSyncUuid,
							batchSize,
							cursor,
							since,
							cutoff,
						});

						const elapsedMs = Date.now() - t0;
						if (elapsedMs < 2500) {
							batchSize = Math.min(maxBatchSize, Math.round(batchSize * 1.4));
						} else if (elapsedMs > 5500) {
							batchSize = Math.max(80, Math.round(batchSize * 0.65));
						}

						if (typeof data?.totalToPush === 'number') {
							stepTotal = data.totalToPush;
						}
						totalMoved += Number(data?.pushed) || 0;
						hasMore = Boolean(data?.hasMore && data?.nextCursor);
						cursor = data?.nextCursor || undefined;
						if (!since && data?.since) since = data.since;
						if (!cutoff && data?.cutoff) cutoff = data.cutoff;

						if (stepTotal > 0) {
							const faltan = Math.max(stepTotal - totalMoved, 0);
							this.clientJob.stepMessage = `${s.label} (${totalMoved.toLocaleString()} de ${stepTotal.toLocaleString()} — faltan ${faltan.toLocaleString()})`;
						} else if (totalMoved > 0) {
							this.clientJob.stepMessage = `${s.label} (${totalMoved.toLocaleString()} enviados)`;
						}

						const stepStart = Math.round((i / totalSteps) * 100);
						const stepEnd = Math.round(((i + 1) / totalSteps) * 100);
						if (hasMore) {
							const span = Math.max(stepEnd - stepStart - 1, 1);
							if (stepTotal > 0) {
								const ratio = Math.min(totalMoved / stepTotal, 1);
								this.clientJob.progress = Math.min(
									stepEnd - 1,
									stepStart + Math.round(ratio * span),
								);
							} else {
								this.clientJob.progress = Math.min(
									stepEnd - 2,
									stepStart +
										Math.floor((batchCount / (batchCount + 8)) * span),
								);
							}
						} else {
							this.clientJob.progress = stepEnd;
						}

						this.clientJob.results[s.key] = { ...data, totalMoved, stepTotal };

						// Ceder el event loop brevemente para no bloquear peticiones activas del usuario
						await new Promise((resolve) => setTimeout(resolve, 25));
					}
				} else {
					const stepStart = Math.round((i / totalSteps) * 100);
					const stepEnd = Math.round(((i + 1) / totalSteps) * 100);
					const data = await this.executeClientSyncStep({
						step: s.key,
						targetUrl: params.targetUrl,
						targetType: params.targetType,
						authHeader: params.authHeader,
						remoteAuthToken: params.remoteAuthToken,
						instituteId: params.instituteId,
						mediaScope: params.mediaScope,
						userSyncUuid: params.userSyncUuid,
						shouldCancel: () => this.clientJob.cancelRequested,
						onProgress: (done, total) => {
							if (total > 0) {
								const span = Math.max(stepEnd - stepStart, 1);
								this.clientJob.progress = Math.min(
									stepEnd,
									stepStart + Math.round((done / total) * span),
								);
								this.clientJob.stepMessage = `${s.label} (${done.toLocaleString()} de ${total.toLocaleString()})`;
							}
						},
					});
					this.clientJob.results[s.key] = data;
					this.clientJob.progress = stepEnd;
				}
			}

			const pushedRecords = Number(
				this.clientJob.results.push?.totalMoved ?? 0,
			);
			const pulledRecords = Number(
				this.clientJob.results.pull?.totalMoved ?? 0,
			);
			const uploadedFiles = Number(
				this.clientJob.results.upload_files?.uploaded ?? 0,
			);
			const downloadedFiles = Number(
				this.clientJob.results.download_files?.downloaded ?? 0,
			);
			this.clientJob.results.summary = {
				pushedRecords,
				pulledRecords,
				uploadedFiles,
				downloadedFiles,
				direction,
				includeDatabase,
				includeFiles,
			};

			const nowIso = new Date().toISOString();
			this.clientJob.currentStep = 'done';
			this.clientJob.progress = 100;
			this.clientJob.stepMessage = '¡Todo quedó al día!';
			this.clientJob.lastSyncAt = nowIso;
			this.clientJob.finishedAt = nowIso;
		} catch (err: any) {
			const msg =
				err?.message ||
				'No se pudo completar la conexión. Verifica que el otro equipo o internet estén disponibles.';
			this.clientJob.currentStep = 'error';
			this.clientJob.errorMessage = msg;
			this.clientJob.stepMessage = msg;
			this.clientJob.finishedAt = new Date().toISOString();
			this.logger.warn(`[SyncService] Error en job de sincronización: ${msg}`);
		} finally {
			this.clientJob.isSyncing = false;
		}
	}

	public async getAvailableYears(
		instituteId?: number,
	): Promise<{ years: number[] }> {
		const yearSet = new Set<number>([new Date().getFullYear()]);
		const candidates = [
			'Lesson',
			'Group',
			'AttendanceSession',
			'PeriodReportSheet',
		];

		for (const entityName of candidates) {
			const meta = this.getEntityMetadataByName(entityName);
			if (!meta || !meta.columns.some((c) => c.propertyName === 'year'))
				continue;
			try {
				const qb = this.dataSource
					.getRepository(meta.target)
					.createQueryBuilder('e')
					.select('DISTINCT e.year', 'year')
					.where('e.year IS NOT NULL');
				const allowed = this.applyInstituteFilter(qb, meta, instituteId);
				if (!allowed) continue;
				const rows = await qb.getRawMany();
				for (const row of rows) {
					const y = Number(row?.year);
					if (Number.isFinite(y) && y >= 2000 && y <= 2100) {
						yearSet.add(y);
					}
				}
			} catch (_) {}
		}

		return {
			years: Array.from(yearSet).sort((a, b) => b - a),
		};
	}

	public async fetchRemoteAvailableYears(params: {
		targetUrl: string;
		targetType: 'lan' | 'cloud';
		authHeader?: string;
		remoteAuthToken?: string;
		instituteId?: number;
		userSyncUuid?: string;
	}): Promise<{ years: number[] }> {
		const baseUrl = String(params.targetUrl || '').replace(/\/+$/, '');
		if (!baseUrl) {
			return this.getAvailableYears(params.instituteId);
		}
		const headers = await this.buildRemoteSyncHeaders({
			instituteId: params.instituteId,
			targetType: params.targetType,
			authHeader: params.authHeader,
			remoteAuthToken: params.remoteAuthToken,
			userSyncUuid: params.userSyncUuid,
		});

		try {
			const resp = await fetch(`${baseUrl}/api/sync/years`, {
				headers,
				signal: AbortSignal.timeout(4500),
			});
			if (resp.ok) {
				const data: any = await resp.json();
				if (Array.isArray(data?.years) && data.years.length > 0) {
					return { years: data.years };
				}
			}
		} catch (_) {}

		return this.getAvailableYears(params.instituteId);
	}
}
