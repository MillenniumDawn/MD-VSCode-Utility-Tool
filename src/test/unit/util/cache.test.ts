import * as assert from "assert";
import { mock } from "node:test";
import type * as cacheModule from "../../../util/cache";
import type { Cache, CacheOptions, PromiseCache, PromiseCacheOptions } from "../../../util/cache";
import { deferred, settle } from "../async";
import { fresh } from "../host";

// Every cache in the process shares one sweep timer. The caches other modules keep must not share
// this file's mocked clock, so it takes a copy of the module with a timer of its own.
const caches = fresh<typeof cacheModule>("../../util/cache");

// A value whose weight can change after it was cached, as an image's does once it is decoded.
interface Sized {
	key: string;
	bytes: number;
}

describe("util/cache", () => {
	const open: { dispose(): void }[] = [];
	// The file each key stands for: the cache asks for its version to know whether it changed.
	let version: Record<string, number>;
	let made: string[];

	function cache<V = string>(options: Partial<CacheOptions<V>> = {}): Cache<V> {
		const result = new caches.Cache<V>({
			life: 0,
			factory: (key) => {
				made.push(key);
				return `${key}#${made.length}` as V;
			},
			...options,
		});
		open.push(result);
		return result;
	}

	function promiseCache<V = string>(options: Partial<PromiseCacheOptions<V>> = {}): PromiseCache<V> {
		const result = new caches.PromiseCache<V>({
			life: 0,
			factory: async (key) => {
				made.push(key);
				return `${key}#${made.length}` as V;
			},
			...options,
		});
		open.push(result);
		return result;
	}

	const sized = (key: string): Sized => {
		made.push(key);
		return { key, bytes: 10 };
	};

	beforeEach(() => {
		mock.timers.enable({ apis: ["Date", "setInterval"] });
		version = {};
		made = [];
	});

	afterEach(() => {
		open.splice(0).forEach((item) => item.dispose());
		mock.timers.reset();
	});

	describe("Cache", () => {
		it("makes a value once per key", () => {
			const c = cache();
			assert.deepStrictEqual([c.get("a"), c.get("a"), c.get("b"), c.get(), c.get("")], ["a#1", "a#1", "b#2", "#3", "#3"]);
		});

		it("asks whether a value changed only once nonExpireLife has passed, and remakes it if so", () => {
			const c = cache({ expireWhenChange: (key) => version[key], nonExpireLife: 200 });
			c.get("a");

			version.a = 1;
			mock.timers.tick(199);
			assert.strictEqual(c.get("a"), "a#1");

			mock.timers.tick(200);
			assert.strictEqual(c.get("a"), "a#2");
			mock.timers.tick(200);
			assert.strictEqual(c.get("a"), "a#2");
		});

		it("serves a value for good when nothing says it changed", () => {
			const c = cache();
			c.get("a");
			mock.timers.tick(1_000_000);
			assert.strictEqual(c.get("a"), "a#1");
		});

		it("forgets a removed key, and everything on clear and dispose", () => {
			const c = cache();
			c.get("a");
			c.get("b");
			c.remove("a");
			assert.deepStrictEqual([c.get("a"), c.get("b")], ["a#3", "b#2"]);
			c.clear();
			assert.deepStrictEqual([c.get("a"), c.get("b")], ["a#4", "b#5"]);
			c.dispose();
			c.dispose();
			assert.strictEqual(c.get("a"), "a#6");
		});

		it("drops the key used longest ago once over maxSize", () => {
			const c = cache({ maxSize: 2 });
			c.get("a");
			c.get("b");
			c.get("a");
			c.get("c");
			assert.deepStrictEqual(made, ["a", "b", "c"]);
			c.get("a");
			c.get("c");
			assert.deepStrictEqual(made, ["a", "b", "c"]);
			c.get("b");
			assert.deepStrictEqual(made, ["a", "b", "c", "b"]);
		});

		it("drops the keys used longest ago once their weights pass maxBytes", () => {
			const c = cache<Sized>({ factory: sized, maxBytes: 25, weigher: (value) => value.bytes });
			c.get("a");
			c.get("b");
			c.get("c");
			c.get("b");
			c.get("c");
			assert.deepStrictEqual(made, ["a", "b", "c"]);
			c.get("a");
			assert.deepStrictEqual(made, ["a", "b", "c", "a"]);
		});

		it("weighs a value again when it is used, since it may have grown", () => {
			const c = cache<Sized>({ factory: sized, maxBytes: 25, weigher: (value) => value.bytes });
			const a = c.get("a");
			c.get("b");
			a.bytes = 20;
			assert.strictEqual(c.get("a"), a);
			c.get("b");
			assert.deepStrictEqual(made, ["a", "b", "b"]);
		});

		it("holds to both limits when both are set, and counts a missing weight as nothing", () => {
			const both = cache<Sized>({ factory: sized, maxSize: 2, maxBytes: 15, weigher: (value) => value.bytes });
			both.get("a");
			both.get("b");
			both.get("b");
			both.get("a");
			assert.deepStrictEqual(made, ["a", "b", "a"]);

			made = [];
			const weightless = cache<Sized>({ factory: sized, maxBytes: 15, weigher: () => undefined as unknown as number });
			weightless.get("a");
			weightless.get("b");
			weightless.get("a");
			assert.deepStrictEqual(made, ["a", "b"]);
		});

		it("sweeps out a key not used for longer than its life", () => {
			const c = cache({ life: 1000 });
			const forever = cache();
			c.get("old");
			forever.get("kept");
			mock.timers.tick(900);
			c.get("fresh");
			mock.timers.tick(300);
			assert.deepStrictEqual([c.get("fresh"), forever.get("kept")], ["fresh#3", "kept#2"]);
			assert.strictEqual(c.get("old"), "old#4");
		});

		it("sweeps every cache on its own life, however many there are", () => {
			const long = cache({ life: 1000 });
			const alsoLong = cache({ life: 1000 });
			const short = cache({ life: 100 });
			long.get("a");
			alsoLong.get("a");
			short.get("a");
			mock.timers.tick(150);
			assert.deepStrictEqual([long.get("a"), alsoLong.get("a"), short.get("a")], ["a#1", "a#2", "a#4"]);

			short.dispose();
			mock.timers.tick(1250);
			assert.deepStrictEqual([long.get("a"), alsoLong.get("a")], ["a#5", "a#6"]);
		});
	});

	describe("PromiseCache", () => {
		it("shares one pending value between everyone asking for the key", async () => {
			const c = promiseCache();
			assert.deepStrictEqual(await Promise.all([c.get("a"), c.get("a"), c.get("b"), c.get()]), ["a#1", "a#1", "b#2", "#3"]);
			assert.strictEqual(await c.get("a"), "a#1");
		});

		it("does not keep a value that came back empty or failed", async () => {
			const results: unknown[] = [undefined, null, new Error("failed"), "found"];
			const c = promiseCache<unknown>({
				factory: async () => {
					const result = results.shift();
					if (result instanceof Error) {
						throw result;
					}
					return result;
				},
				maxBytes: 100,
				weigher: () => 10,
			});
			assert.strictEqual(await c.get("a"), undefined);
			assert.strictEqual(await c.get("a"), null);
			await assert.rejects(c.get("a"), /failed/);
			assert.strictEqual(await c.get("a"), "found");
			assert.strictEqual(await c.get("a"), "found");
		});

		it("asks whether a value changed only once nonExpireLife has passed, and remakes it if so", async () => {
			const c = promiseCache({ expireWhenChange: async (key) => version[key], nonExpireLife: 200 });
			await c.get("a");

			version.a = 1;
			mock.timers.tick(199);
			assert.strictEqual(await c.get("a"), "a#1");

			mock.timers.tick(200);
			assert.strictEqual(await c.get("a"), "a#2");
			mock.timers.tick(200);
			assert.strictEqual(await c.get("a"), "a#2");
		});

		it("keeps a replacement when an expired pending value settles empty or fails", async () => {
			for (const outcome of ["reject", "null", "undefined"] as const) {
				const old = deferred<unknown>();
				const replacement = deferred<unknown>();
				let calls = 0;
				let token = 0;
				const c = promiseCache<unknown>({
					expireWhenChange: () => token,
					nonExpireLife: 200,
					factory: () => (++calls === 1 ? old.promise : replacement.promise),
				});

				const oldValue = c.get("a");
				mock.timers.tick(201);
				token++;
				const newValue = c.get("a");
				await settle();
				assert.strictEqual(calls, 2);

				if (outcome === "reject") {
					old.reject(new Error("old failed"));
					await assert.rejects(oldValue, /old failed/);
				} else {
					old.resolve(outcome === "null" ? null : undefined);
					await oldValue;
				}

				replacement.resolve("new value");
				assert.strictEqual(await newValue, "new value");
				assert.strictEqual(await c.get("a"), "new value");
				assert.strictEqual(calls, 2);
			}
		});

		it("forgets a removed key, and everything on clear", async () => {
			const c = promiseCache();
			await c.get("a");
			await c.get("b");
			c.remove("a");
			assert.deepStrictEqual([await c.get("a"), await c.get("b")], ["a#3", "b#2"]);
			c.clear();
			assert.strictEqual(await c.get("b"), "b#4");
		});

		it("weighs a value once it is there, and again when it is used", async () => {
			const c = promiseCache<Sized>({ factory: async (key) => sized(key), maxBytes: 25, weigher: (value) => value.bytes });
			await c.get("a");
			await c.get("b");
			await c.get("c");
			const b = await c.get("b");
			await c.get("c");
			assert.deepStrictEqual(made, ["a", "b", "c"]);

			b.bytes = 20;
			await c.get("b");
			await c.get("c");
			assert.deepStrictEqual(made, ["a", "b", "c", "c"]);
		});

		it("drops the key used longest ago once over maxSize", async () => {
			const c = promiseCache({ maxSize: 1 });
			await c.get("a");
			await c.get("b");
			await c.get("a");
			assert.deepStrictEqual(made, ["a", "b", "a"]);
		});
	});

	describe("byte limit bookkeeping", () => {
		// 160 entries of 10 bytes fill the limit exactly. There are enough of them that a few misses
		// do not re-weigh every entry, which would hide a wrong running total.
		const count = 160;
		let weighed: number;

		const weigher = (value: Sized) => {
			weighed++;
			return value.bytes;
		};

		const timesMade = (key: string) => made.filter((k) => k === key).length;

		beforeEach(() => {
			weighed = 0;
		});

		async function fill(c: PromiseCache<Sized>): Promise<Sized[]> {
			const values: Sized[] = [];
			for (let i = 0; i < count; i++) {
				values.push(await c.get(`k${i}`));
			}
			return values;
		}

		// The cache holds exactly its limit: the oldest entry is still there, and one more drops
		// only the oldest.
		async function assertExactlyFull(c: PromiseCache<Sized>): Promise<void> {
			await c.get("k0");
			assert.strictEqual(timesMade("k0"), 1);
			await c.get("extra");
			await c.get("k2");
			assert.strictEqual(timesMade("k2"), 1);
			await c.get("k1");
			assert.strictEqual(timesMade("k1"), 2);
		}

		it("weighs a bounded number of times per miss, under and over the limit", async () => {
			const inserts = 2000;
			for (const c of [
				cache<Sized>({ factory: sized, maxBytes: inserts * 10, weigher }),
				promiseCache<Sized>({ factory: async (key) => sized(key), maxBytes: inserts * 10, weigher }),
			]) {
				for (const round of ["filling", "evicting"]) {
					weighed = 0;
					for (let i = 0; i < inserts; i++) {
						await c.get(`${round}${i}`);
					}
					assert.ok(weighed <= 10 * inserts, `${round}: ${weighed} weigher calls`);
				}
			}
		});

		it("counts growth of a value nobody uses within an eighth of the entry count in misses", async () => {
			const c = promiseCache<Sized>({ factory: async (key) => sized(key), maxBytes: 1000, weigher });
			let last: Sized | undefined;
			for (let i = 0; i < 80; i++) {
				last = await c.get(`k${i}`);
			}
			last!.bytes += 500;
			// 92 entries after these, an eighth of which is 12.
			for (let i = 0; i < 12; i++) {
				await c.get(`more${i}`);
			}
			await c.get("k0");
			assert.strictEqual(timesMade("k0"), 2);
		});

		const departures: { name: string; leave(c: PromiseCache<Sized>): Promise<unknown> }[] = [
			{
				name: "removed",
				leave: async (c) => c.remove("k100"),
			},
			{
				name: "replaced",
				leave: async (c) => {
					version.k100 = 1;
					mock.timers.tick(201);
					await c.get("k100");
					c.remove("k100");
				},
			},
		];

		for (const { name, leave } of departures) {
			it(`takes the weight of an entry that was ${name} off the total`, async () => {
				const c = promiseCache<Sized>({
					factory: async (key) => sized(key),
					expireWhenChange: (key) => version[key],
					maxBytes: count * 10,
					weigher,
				});
				await fill(c);
				weighed = 0;

				await leave(c);
				await c.get("new");
				await assertExactlyFull(c);
				assert.ok(weighed < count, "a full re-weigh would have hidden a wrong total");
			});
		}

		for (const outcome of ["fails", "comes back empty"]) {
			it(`keeps no weight for an entry whose replacement ${outcome}`, async () => {
				let broken = false;
				const c = promiseCache<Sized>({
					factory: async (key) => {
						if (broken && key === "k100") {
							if (outcome === "fails") {
								throw new Error("failed");
							}
							return undefined as unknown as Sized;
						}
						return sized(key);
					},
					expireWhenChange: (key) => version[key],
					maxBytes: count * 10,
					weigher,
				});
				await fill(c);
				weighed = 0;

				broken = true;
				version.k100 = 1;
				mock.timers.tick(201);
				await c.get("k100").catch(() => undefined);
				await c.get("new");
				await assertExactlyFull(c);
				assert.ok(weighed < count);
			});
		}

		for (const replaced of [false, true]) {
			const fate = replaced ? "replaced" : "removed";
			it(`does not bring back an entry ${fate} while its expiry check is pending`, async () => {
				const c = promiseCache({ expireWhenChange: (key) => version[key], maxSize: 10 });
				await c.get("a");
				const gate = deferred<undefined>();
				version.a = gate.promise as unknown as number;
				mock.timers.tick(201);
				const pending = c.get("a");
				c.remove("a");
				delete version.a;
				if (replaced) {
					await c.get("a");
				}
				gate.resolve(undefined);

				assert.strictEqual(await pending, "a#1");
				assert.strictEqual(await c.get("a"), "a#2");
			});
		}

		it("counts a key once when it is replaced while its value is pending", async () => {
			const first = deferred<Sized>();
			let held = false;
			const c = promiseCache<Sized>({
				factory: (key) => {
					if (held && key === "k100") {
						held = false;
						return first.promise;
					}
					return Promise.resolve(sized(key));
				},
				expireWhenChange: (key) => version[key],
				maxBytes: count * 10,
				weigher,
			});
			await fill(c);
			weighed = 0;

			held = true;
			version.k100 = 1;
			mock.timers.tick(201);
			const replaced = c.get("k100");
			await settle();
			version.k100 = 2;
			mock.timers.tick(201);
			await c.get("k100");
			first.resolve({ key: "k100", bytes: 500 });
			await replaced;

			await assertExactlyFull(c);
			assert.ok(weighed < count);
		});

		it("takes swept entries off the total", async () => {
			const c = promiseCache<Sized>({ factory: async (key) => sized(key), life: 1000, maxBytes: count * 10, weigher });
			await fill(c);
			mock.timers.tick(900);
			for (let i = 0; i < count; i++) {
				if (i !== 100) {
					await c.get(`k${i}`);
				}
			}
			weighed = 0;
			mock.timers.tick(300);

			await c.get("new");
			await assertExactlyFull(c);
			assert.ok(weighed < count);
		});

		it("starts from nothing after clear", async () => {
			const c = promiseCache<Sized>({ factory: async (key) => sized(key), maxBytes: count * 10, weigher });
			await fill(c);
			c.clear();
			made = [];
			await fill(c);
			await assertExactlyFull(c);
		});

		it("drops everything for a value heavier than the limit, then fills up as before", async () => {
			const c = promiseCache<Sized>({
				factory: async (key) => ({ ...sized(key), bytes: key === "huge" ? count * 10 + 1 : 10 }),
				maxBytes: count * 10,
				weigher,
			});
			await c.get("a");
			await c.get("huge");
			await c.get("huge");
			assert.strictEqual(timesMade("huge"), 2);

			made = [];
			await fill(c);
			await assertExactlyFull(c);
		});
	});
});
