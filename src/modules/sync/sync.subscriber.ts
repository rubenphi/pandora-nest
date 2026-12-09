import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
	DataSource,
	EntityManager,
	EntityMetadata,
	EntitySubscriberInterface,
	InsertEvent,
	RemoveEvent,
	SoftRemoveEvent,
	UpdateEvent,
} from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { getLocalDeviceId } from '../../common/utils/device-id.util';
import { SYNC_INFRA_ENTITIES } from './sync.constants';
import { isInsideSyncApply } from './sync.context';
import { SyncOperation, SyncOutbox } from './entities/sync-outbox.entity';

@Injectable()
export class SyncSubscriber implements EntitySubscriberInterface {
	private readonly logger = new Logger(SyncSubscriber.name);

	constructor(@InjectDataSource() private readonly dataSource: DataSource) {
		const alreadyRegistered = this.dataSource.subscribers.some(
			(sub) => sub instanceof SyncSubscriber,
		);
		if (!alreadyRegistered) {
			this.dataSource.subscribers.push(this);
		}
	}

	private isSyncable(metadata?: EntityMetadata): boolean {
		if (!metadata) return false;
		if (SYNC_INFRA_ENTITIES.has(metadata.name)) return false;
		return metadata.columns.some((col) => col.propertyName === 'syncUuid');
	}

	beforeInsert(event: InsertEvent<any>) {
		if (!this.isSyncable(event.metadata) || !event.entity) return;

		if (!event.entity.syncUuid) {
			event.entity.syncUuid = uuidv4();
		}
		if (!event.entity.originDeviceId) {
			event.entity.originDeviceId = getLocalDeviceId();
		}
	}

	async afterInsert(event: InsertEvent<any>) {
		if (isInsideSyncApply()) return;
		if (!this.isSyncable(event.metadata) || !event.entity) return;
		await this.enqueueChange(event.manager, event.metadata, event.entity, 'INSERT');
	}

	async afterUpdate(event: UpdateEvent<any>) {
		if (isInsideSyncApply()) return;
		if (!this.isSyncable(event.metadata)) return;

		const entity = event.entity || event.databaseEntity;
		if (!entity) return;

		const operation: SyncOperation = entity.deletedAt ? 'DELETE' : 'UPDATE';
		await this.enqueueChange(event.manager, event.metadata, entity, operation);
	}

	async afterSoftRemove(event: SoftRemoveEvent<any>) {
		if (isInsideSyncApply()) return;
		if (!this.isSyncable(event.metadata)) return;
		const entity = event.entity || event.databaseEntity;
		if (!entity) return;
		await this.enqueueChange(event.manager, event.metadata, entity, 'DELETE');
	}

	async afterRemove(event: RemoveEvent<any>) {
		if (isInsideSyncApply()) return;
		if (!this.isSyncable(event.metadata)) return;
		const entity = event.entity || event.databaseEntity;
		if (!entity) return;
		await this.enqueueChange(event.manager, event.metadata, entity, 'DELETE');
	}

	private async enqueueChange(
		manager: EntityManager,
		metadata: EntityMetadata,
		rawEntity: Record<string, any>,
		operation: SyncOperation,
	): Promise<void> {
		try {
			const pkCol = metadata.primaryColumns[0]?.propertyName || 'id';
			const recordId = rawEntity[pkCol] ?? null;

			let fullEntity = rawEntity;
			if (recordId !== null && (!rawEntity.syncUuid || operation === 'UPDATE')) {
				const found = await manager
					.getRepository(metadata.target)
					.createQueryBuilder('e')
					.withDeleted()
					.where(`e.${pkCol} = :id`, { id: recordId })
					.getOne();
				if (found) {
					fullEntity = found;
				}
			}

			const syncUuid = fullEntity.syncUuid || uuidv4();
			const payload = await this.buildSerializablePayload(manager, metadata, fullEntity, syncUuid);

			const outboxRepo = manager.getRepository(SyncOutbox);
			await outboxRepo.insert({
				entityName: metadata.name,
				recordId: typeof recordId === 'number' ? recordId : null,
				syncUuid,
				operation,
				payloadJson: JSON.stringify(payload),
				syncedAt: null,
			});
		} catch (err: any) {
			this.logger.warn(
				`[SyncSubscriber] No se pudo encolar cambio en ${metadata.name}: ${err?.message || err}`,
			);
		}
	}

	/**
	 * Serializa columnas escalares + mapeo de relaciones ManyToOne/OneToOne a sus syncUuid remotos.
	 */
	private async buildSerializablePayload(
		manager: EntityManager,
		metadata: EntityMetadata,
		entity: Record<string, any>,
		syncUuid: string,
	): Promise<Record<string, any>> {
		const data: Record<string, any> = {};
		const fkRefs: Record<string, { targetEntity: string; syncUuid: string }> = {};

		for (const col of metadata.columns) {
			if (col.isPrimary) continue;
			const val = entity[col.propertyName];
			if (val !== undefined) {
				data[col.propertyName] = val instanceof Date ? val.toISOString() : val;
			}
		}

		data.syncUuid = syncUuid;
		data.originDeviceId = entity.originDeviceId || getLocalDeviceId();
		if (!data.updatedAt) {
			data.updatedAt = new Date().toISOString();
		}

		// Resolver relaciones ManyToOne / owning OneToOne a syncUuid
		for (const rel of metadata.relations) {
			if (!rel.isManyToOne && !(rel.isOneToOne && rel.isOwning)) continue;
			const relMeta = rel.inverseEntityMetadata;
			if (!relMeta) continue;

			const relVal = entity[rel.propertyName];
			let relatedPk: any = null;
			let relatedSyncUuid: string | null = null;

			if (relVal && typeof relVal === 'object') {
				relatedSyncUuid = relVal.syncUuid || null;
				const relPkProp = relMeta.primaryColumns[0]?.propertyName || 'id';
				relatedPk = relVal[relPkProp] ?? null;
			}

			if (!relatedPk && rel.joinColumns.length > 0) {
				const joinCol = rel.joinColumns[0];
				const propVal = entity[joinCol.propertyName];
				if (propVal !== undefined && propVal !== null && typeof propVal !== 'object') {
					relatedPk = propVal;
				}
			}

			if (!relatedSyncUuid && relatedPk !== null) {
				const relPkProp = relMeta.primaryColumns[0]?.propertyName || 'id';
				const targetRow = await manager
					.getRepository(relMeta.target)
					.createQueryBuilder('r')
					.select([`r.${relPkProp}`, 'r.syncUuid'])
					.withDeleted()
					.where(`r.${relPkProp} = :id`, { id: relatedPk })
					.getOne();
				if (targetRow && (targetRow as any).syncUuid) {
					relatedSyncUuid = (targetRow as any).syncUuid;
				}
			}

			if (relatedSyncUuid) {
				fkRefs[rel.propertyName] = {
					targetEntity: relMeta.name,
					syncUuid: relatedSyncUuid,
				};
			}
		}

		return {
			entityName: metadata.name,
			syncUuid,
			data,
			fkRefs,
		};
	}
}
