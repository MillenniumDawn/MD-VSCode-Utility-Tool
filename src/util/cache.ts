export interface CacheOptions<V> {
	factory(key: string): V;
	expireWhenChange?(key: string, cachedValue: V): unknown;
	life: number;
	nonExpireLife?: number;
	/** Maximum number of entries kept. When exceeded, the least recently accessed entries are evicted. Unbounded when undefined. */
	maxSize?: number;
	/** Maximum total weight (e.g. bytes) kept. When exceeded, least recently accessed entries are evicted. Needs `weigher`. */
	maxBytes?: number;
	/**
	 * Weight of a value, used together with `maxBytes`. Defaults to 0 (count-only eviction) when
	 * omitted. It may read fields the value populates lazily after it was cached: it is re-evaluated
	 * on every access to the entry, and for all entries once per `entries / 8` misses.
	 */
	weigher?(value: V): number;
}

export interface PromiseCacheOptions<V>
	extends Omit<CacheOptions<Promise<V>>, "weigher"> {
	expireWhenChange?(key: string, cachedValue: Promise<V>): unknown;
	/** Weight of the resolved value, used together with `maxBytes`; re-evaluated like `CacheOptions.weigher`. */
	weigher?(value: V): number;
}

interface CacheEntry<V> {
	value: V;
	expiryToken: unknown;
	lastAccess: number;
	// Last computed weight, which is what the running total holds, and the function that recomputes
	// it. A value can grow after it was cached (an image memoizes its data URI, a sprite its frames).
	weight: number;
	weigh?: () => number;
}

// One timer for every cache, rather than one per cache. Each instance keeps its own life; the
// shared tick runs at the shortest of them, so nothing sweeps less often than it did, and a host
// holding dozens of caches wakes up once instead of dozens of times.
interface SweepEntry {
	sweepInterval: number;
	tryClean(): void;
}

const sweptCaches = new Set<SweepEntry>();
let sweeperToken: NodeJS.Timeout | null = null;
let sweeperInterval = 0;

function rescheduleSweeper(): void {
	let shortest = Infinity;
	for (const cache of sweptCaches) {
		shortest = Math.min(shortest, cache.sweepInterval);
	}

	if (shortest === Infinity) {
		if (sweeperToken !== null) {
			clearInterval(sweeperToken);
			sweeperToken = null;
		}
		sweeperInterval = 0;
		return;
	}

	if (sweeperToken !== null && sweeperInterval === shortest) {
		return;
	}

	if (sweeperToken !== null) {
		clearInterval(sweeperToken);
	}
	sweeperInterval = shortest;
	sweeperToken = setInterval(() => {
		for (const cache of sweptCaches) {
			cache.tryClean();
		}
	}, shortest);
	// A cache sweep is never a reason to keep the process alive.
	if (
		typeof (sweeperToken as unknown as { unref?: () => void }).unref ===
		"function"
	) {
		(sweeperToken as unknown as { unref: () => void }).unref();
	}
}

// Every entry is re-weighed once per (entry count / this) misses: about this many weigher calls per
// miss, and growth of an entry nobody accesses is counted within (entry count / this) misses.
const reweighAllDivisor = 8;

export class Cache<V> {
	// Iterates from the least to the most recently used entry.
	protected _cache = new Map<string, CacheEntry<V>>();
	// Sum of the entries' weights. Entries and weights change only through setEntry, deleteEntry,
	// setWeight, weighAll and clear, which keep it right.
	private _totalWeight = 0;
	private _missesSinceWeighAll = 0;
	private readonly _sweepEntry: SweepEntry | null;

	protected setEntry(key: string, entry: CacheEntry<V>): void {
		// Deleted first: Map.set on a present key would keep its old place in the order.
		this.deleteEntry(key);
		this._cache.set(key, entry);
		this._totalWeight += entry.weight;
		this._missesSinceWeighAll++;
	}

	private deleteEntry(key: string): void {
		const entry = this._cache.get(key);
		if (entry) {
			this._cache.delete(key);
			this._totalWeight -= entry.weight;
		}
	}

	// For an entry that is in the cache.
	protected setWeight(entry: CacheEntry<V>, weight: number): void {
		this._totalWeight += weight - entry.weight;
		entry.weight = weight;
	}

	private weighAll(): void {
		let total = 0;
		for (const entry of this._cache.values()) {
			if (entry.weigh) {
				entry.weight = entry.weigh();
			}
			total += entry.weight;
		}
		this._totalWeight = total;
		this._missesSinceWeighAll = 0;
	}

	// Marks an entry as just used. It may have been removed or replaced while the caller awaited its
	// expiry token, and then it must not come back.
	protected touch(key: string, entry: CacheEntry<V>): void {
		if (this._cache.get(key) !== entry) {
			return;
		}
		this._cache.delete(key);
		this._cache.set(key, entry);
		this.reweigh(entry);
	}

	constructor(protected readonly options: CacheOptions<V>) {
		if (options.life > 0) {
			this._sweepEntry = {
				sweepInterval: options.life / 5,
				tryClean: () => this.tryClean(),
			};
			sweptCaches.add(this._sweepEntry);
			rescheduleSweeper();
		} else {
			this._sweepEntry = null;
		}
		if (!options.expireWhenChange) {
			options.expireWhenChange = () => undefined;
		}
		if (options.nonExpireLife === undefined) {
			options.nonExpireLife = 200;
		}
	}

	public get(key: string = ""): V {
		const cacheEntry = this._cache.get(key);
		const now = Date.now();
		let expireToken: unknown = undefined;
		if (
			cacheEntry &&
			(now - cacheEntry.lastAccess < this.options.nonExpireLife! ||
				(expireToken = this.options.expireWhenChange!(
					key,
					cacheEntry.value,
				)) === cacheEntry.expiryToken)
		) {
			cacheEntry.lastAccess = now;
			this.touch(key, cacheEntry);
			return cacheEntry.value;
		}

		const value = this.options.factory(key);
		const weigher = this.options.weigher;
		const weigh = weigher ? () => weigher(value) ?? 0 : undefined;
		const newEntry: CacheEntry<V> = {
			lastAccess: now,
			expiryToken: expireToken ?? this.options.expireWhenChange!(key, value),
			value,
			weight: weigh ? weigh() : 0,
			weigh,
		};

		this.setEntry(key, newEntry);
		this.enforceLimits();
		return newEntry.value;
	}

	public remove(key: string = ""): void {
		this.deleteEntry(key);
	}

	public clear(): void {
		this._cache.clear();
		this._totalWeight = 0;
		this._missesSinceWeighAll = 0;
	}

	public dispose(): void {
		this.clear();
		if (this._sweepEntry !== null && sweptCaches.delete(this._sweepEntry)) {
			rescheduleSweeper();
		}
	}

	private tryClean(): void {
		const now = Date.now();
		for (const [key, entry] of this._cache) {
			if (entry.lastAccess + this.options.life < now) {
				this.deleteEntry(key);
			}
		}
	}

	// Refreshes the weight of an entry that was just accessed; when it changed, the totals are
	// re-checked so a value that grew since it was cached is accounted for from this access on.
	private reweigh(entry: CacheEntry<V>): void {
		if (this.options.maxBytes === undefined || !entry.weigh) {
			return;
		}
		const weight = entry.weigh();
		if (weight !== entry.weight) {
			this.setWeight(entry, weight);
			this.enforceLimits();
		}
	}

	protected enforceLimits(): void {
		const { maxSize, maxBytes } = this.options;
		if (maxSize === undefined && maxBytes === undefined) {
			return;
		}
		if (
			maxBytes !== undefined &&
			this._missesSinceWeighAll * reweighAllDivisor >= this._cache.size
		) {
			this.weighAll();
		}

		const over = () =>
			(maxSize !== undefined && this._cache.size > maxSize) ||
			(maxBytes !== undefined && this._totalWeight > maxBytes);
		if (!over()) {
			return;
		}

		// Evict least recently accessed entries until back under both limits.
		for (const key of this._cache.keys()) {
			this.deleteEntry(key);
			if (!over()) {
				break;
			}
		}
	}
}

export class PromiseCache<V> extends Cache<Promise<V>> {
	private readonly pweigher?: (value: V) => number;

	constructor(options: PromiseCacheOptions<V>) {
		const { weigher, ...rest } = options;
		super({
			...rest,
			factory: (key) => {
				const wrapped: Promise<V> = options.factory(key).then(
					(value) => {
						if ((value === null || value === undefined) && this._cache.get(key)?.value === wrapped) {
							this.remove(key);
						}
						return value;
					},
					(error) => {
						if (this._cache.get(key)?.value === wrapped) {
							this.remove(key);
						}
						return Promise.reject<V>(error);
					},
				);
				return wrapped;
			},
		});
		this.pweigher = weigher;
	}

	public override async get(key: string = ""): Promise<V> {
		const cacheEntry = this._cache.get(key);
		const now = Date.now();
		let expireToken: unknown = undefined;
		if (
			cacheEntry &&
			(now - cacheEntry.lastAccess < this.options.nonExpireLife! ||
				(await (expireToken = Promise.resolve(
					this.options.expireWhenChange!(key, cacheEntry.value),
				))) === (await cacheEntry.expiryToken))
		) {
			cacheEntry.lastAccess = now;
			this.touch(key, cacheEntry);
			return await cacheEntry.value;
		}

		const value = this.options.factory(key);
		const newEntry: CacheEntry<Promise<V>> = {
			lastAccess: now,
			expiryToken:
				expireToken ??
				Promise.resolve(this.options.expireWhenChange!(key, value)),
			value,
			weight: 0,
		};

		this.setEntry(key, newEntry);

		// The weight is only known once the promise resolves; update it then and re-check limits.
		const weigher = this.pweigher;
		if (weigher && this.options.maxBytes !== undefined) {
			value.then(
				(v) => {
					if (this._cache.get(key) === newEntry && v !== null && v !== undefined) {
						newEntry.weigh = () => weigher(v) ?? 0;
						this.setWeight(newEntry, newEntry.weigh());
						this.enforceLimits();
					}
				},
				() => {
					/* rejected promises are removed by the factory wrapper */
				},
			);
		}

		this.enforceLimits();
		return await newEntry.value;
	}
}
