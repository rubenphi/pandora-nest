import { AsyncLocalStorage } from 'async_hooks';

export interface SyncExecutionContext {
	isSyncApply: boolean;
	originDeviceId?: string;
}

export const syncContextStorage = new AsyncLocalStorage<SyncExecutionContext>();

export function isInsideSyncApply(): boolean {
	const store = syncContextStorage.getStore();
	return Boolean(store?.isSyncApply);
}

export function runInsideSyncApply<T>(fn: () => Promise<T>, originDeviceId?: string): Promise<T> {
	return syncContextStorage.run({ isSyncApply: true, originDeviceId }, fn);
}
