/**
 * Bounded in-memory TTL cache for hot request-path lookups (JWT user validation
 * and allowed course IDs per user/role).
 */
export class MemoryTtlCache<K, V> {
	private readonly store = new Map<K, { value: V; expiresAt: number }>();

	constructor(
		private readonly ttlMs: number,
		private readonly maxEntries = 500,
	) {}

	get(key: K): V | undefined {
		const entry = this.store.get(key);
		if (!entry) return undefined;
		if (Date.now() > entry.expiresAt) {
			this.store.delete(key);
			return undefined;
		}
		return entry.value;
	}

	set(key: K, value: V): void {
		if (this.store.has(key)) {
			this.store.delete(key);
		} else if (this.store.size >= this.maxEntries) {
			const oldestKey = this.store.keys().next().value;
			if (oldestKey !== undefined) {
				this.store.delete(oldestKey);
			}
		}
		this.store.set(key, {
			value,
			expiresAt: Date.now() + this.ttlMs,
		});
	}

	delete(key: K): void {
		this.store.delete(key);
	}

	deleteByPrefix(prefix: string): void {
		for (const key of this.store.keys()) {
			if (typeof key === 'string' && key.startsWith(prefix)) {
				this.store.delete(key);
			}
		}
	}

	clear(): void {
		this.store.clear();
	}
}

export const userAuthCache = new MemoryTtlCache<number, any>(45_000, 500);
export const allowedCourseIdsCache = new MemoryTtlCache<string, number[]>(45_000, 500);

export function invalidateUserCache(userId: number): void {
	if (!userId) return;
	userAuthCache.delete(Number(userId));
	allowedCourseIdsCache.deleteByPrefix(`${Number(userId)}:`);
}

export function invalidateAllowedCoursesCache(userId?: number): void {
	if (userId) {
		allowedCourseIdsCache.deleteByPrefix(`${Number(userId)}:`);
		return;
	}
	allowedCourseIdsCache.clear();
}
