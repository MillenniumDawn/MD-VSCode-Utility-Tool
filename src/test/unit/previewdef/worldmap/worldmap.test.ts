import * as assert from "assert";
import { mock } from "node:test";
import { WorldMap } from "../../../../previewdef/worldmap/worldmap";
import { WorldMapData } from "../../../../previewdef/worldmap/definitions";
import { Loader, type LoaderSession } from "../../../../util/loader/loader";
import { handOver } from "../../host";

function emptyMap(width: number): WorldMapData {
	return {
		width,
		height: 2,
		provinces: [],
		states: [],
		countries: [],
		strategicRegions: [],
		supplyAreas: [],
		railways: [],
		supplyNodes: [],
		provincesCount: 0,
		statesCount: 0,
		countriesCount: 0,
		strategicRegionsCount: 0,
		supplyAreasCount: 0,
		railwaysCount: 0,
		supplyNodesCount: 0,
		badProvincesCount: 0,
		badStatesCount: 0,
		badStrategicRegionsCount: 0,
		badSupplyAreasCount: 0,
		continents: [],
		terrains: [],
		resources: [],
		rivers: [],
		warnings: [],
	};
}

interface Deferred {
	promise: Promise<void>;
	resolve: () => void;
	reject: (e: unknown) => void;
}

function deferred(): Deferred {
	let resolve!: () => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// Stands in for WorldMapLoader. Each summary load takes results[count] once its gate resolves;
// getWorldMap serves the loaded map the loader would have cached, without loading again.
function summaryLoader(results: WorldMapData[], gates: (Deferred | undefined)[]) {
	const state = { loads: 0, reads: 0 };
	const loader = {
		load: async () => {
			const call = state.loads++;
			const gate = gates[call];
			if (gate) {
				await gate.promise;
			}
			return {
				result: results[call],
				dependencies: ["map/default.map"],
				warnings: [],
			};
		},
		getWorldMap: async () => {
			state.reads++;
			return results[state.loads - 1] ?? results[0];
		},
		shallowForceReload: () => undefined,
		onProgress: () => ({ dispose() {} }),
	};
	return { state, loader: loader as unknown as WorldMap["worldMapLoader"] };
}

function itemLoader(result: WorldMapData, gate?: Deferred) {
	const state = { reads: 0 };
	const loader = {
		getWorldMap: async () => {
			state.reads++;
			if (gate) {
				await gate.promise;
			}
			return result;
		},
		shallowForceReload: () => undefined,
		onProgress: () => ({ dispose() {} }),
	};
	return { state, loader: loader as unknown as WorldMap["worldMapLoader"] };
}

function webviewPanel(posts: unknown[], postGate?: Deferred) {
	return {
		webview: {
			postMessage: async (message: unknown) => {
				posts.push(message);
				if (postGate) {
					await postGate.promise;
				}
				return true;
			},
		},
		visible: true,
	};
}

function quietErrors(): { messages: unknown[][]; restore(): void } {
	const messages: unknown[][] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => {
		messages.push(args);
	};
	return {
		messages,
		restore: () => {
			console.error = original;
		},
	};
}

function hide(wm: WorldMap): void {
	(wm.panel as any).visible = false;
	(wm as any).onViewStateChanged();
}

function show(wm: WorldMap): void {
	(wm.panel as any).visible = true;
	(wm as any).onViewStateChanged();
}

describe("previewdef/worldmap/WorldMap releaseMemory", () => {
	let configuration: Record<string, unknown>;

	beforeEach(() => {
		// The summary path re-reads mdHoi4Utilities.enableSupplyArea on every load, to keep the
		// page's supply-area controls in step.
		configuration = { enableSupplyArea: false };
		handOver({
			Disposable: {
				from: () => ({ dispose: () => undefined }),
			},
			window: {
				createOutputChannel: () => ({
					appendLine: () => undefined,
					dispose: () => undefined,
				}),
			},
			workspace: {
				getConfiguration: () => configuration,
			},
		} as any);
	});

	it("a load settling after a deferred hide answers the webview, then releases the loader", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const mapA = emptyMap(11);
		const gate = deferred();
		const { loader } = summaryLoader([mapA], [gate]);
		(wm as any).worldMapLoader = loader;

		const settled = (wm as any).onMessage({ command: "loaded", force: true });
		hide(wm);

		assert.strictEqual((wm as any).cachedWorldMap, undefined);
		assert.strictEqual((wm as any).worldMapLoader, loader, "the loader stays while it is owed a response");
		assert.deepStrictEqual(posts, []);

		gate.resolve();
		await settled;

		assert.strictEqual((posts[0] as { command: string }).command, "provincemapsummary");
		assert.strictEqual((posts[0] as { data: WorldMapData }).data.width, 11);
		assert.strictEqual((wm as any).cachedWorldMap, undefined, "the settled load keeps no cache");
		assert.notStrictEqual((wm as any).worldMapLoader, loader, "the release came after the response");
	});

	it("a webview message is never serialized for the debug log", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = summaryLoader([emptyMap(3)], []);
		(wm as any).worldMapLoader = loader;
		const loaded = { command: "loaded", force: true };
		const unknown = { command: "not-a-command", png: new Uint8Array(16) };
		const serialized: unknown[] = [];
		const stringify = JSON.stringify;
		JSON.stringify = ((value: unknown, ...rest: unknown[]) => {
			serialized.push(value);
			return (stringify as (...args: unknown[]) => string)(value, ...rest);
		}) as typeof JSON.stringify;
		try {
			await (wm as any).onMessage(loaded);
			await (wm as any).onMessage(unknown);
		} finally {
			JSON.stringify = stringify;
		}

		assert.ok(!serialized.includes(loaded));
		assert.ok(!serialized.includes(unknown));
		assert.strictEqual((posts[0] as { command: string }).command, "provincemapsummary");
	});

	it("a hide drops the cached map at once and the loader when nothing still owes a response", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = summaryLoader([emptyMap(5)], []);
		(wm as any).worldMapLoader = loader;
		await (wm as any).onMessage({ command: "loaded", force: true });
		assert.ok((wm as any).cachedWorldMap);

		hide(wm);

		assert.strictEqual((wm as any).cachedWorldMap, undefined);
		assert.notStrictEqual((wm as any).worldMapLoader, loader);
	});

	it("a visible reload after a release loads on the fresh loader and caches its result again", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const first = emptyMap(4);
		const second = emptyMap(7);
		const secondGate = deferred();
		(wm as any).worldMapLoader = summaryLoader([first], []).loader;
		await (wm as any).onMessage({ command: "loaded", force: true });

		hide(wm);
		assert.strictEqual((wm as any).cachedWorldMap, undefined);

		const fresh = summaryLoader([second], [secondGate]);
		(wm as any).worldMapLoader = fresh.loader;
		show(wm);
		const reload = (wm as any).onMessage({ command: "loaded", force: true });
		secondGate.resolve();
		await reload;

		assert.strictEqual((wm as any).cachedWorldMap, second);
		assert.strictEqual((wm as any).worldMapLoader, fresh.loader);
		assert.deepStrictEqual(
			posts.map((p) => (p as { command: string }).command),
			["provincemapsummary", "provincemapsummary"],
		);
		assert.strictEqual((posts[1] as { data: WorldMapData }).data.width, 7);
	});

	it("a map-item response posting after a hide finishes before the loader is released", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const mapA = emptyMap(3);
		(mapA as any).provinces = ["p0"];
		const gate = deferred();
		const { loader } = itemLoader(mapA, gate);
		(wm as any).worldMapLoader = loader;

		const settled = (wm as any).onMessage({
			command: "requestprovinces",
			start: 0,
			end: 1,
		});
		hide(wm);

		assert.strictEqual((wm as any).worldMapLoader, loader, "the loader stays while its slice is owed");

		gate.resolve();
		await settled;

		assert.deepStrictEqual(posts, [
			{ command: "provinces", data: '["p0"]', start: 0, end: 1 },
		]);
		assert.strictEqual((wm as any).cachedWorldMap, undefined);
		assert.notStrictEqual((wm as any).worldMapLoader, loader, "the release happened after the response");

		const next = emptyMap(9);
		(next as any).provinces = ["q0", "q1"];
		(wm as any).worldMapLoader = itemLoader(next).loader;
		show(wm);
		await (wm as any).onMessage({
			command: "requestprovinces",
			start: 0,
			end: 2,
		});

		assert.deepStrictEqual(
			posts[posts.length - 1],
			{ command: "provinces", data: '["q0","q1"]', start: 0, end: 2 },
			"the next request is served from the loader now in place",
		);
	});

	it("an item request that starts hidden does not load or send the map", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		hide(wm);

		const mapA = emptyMap(30);
		(mapA as any).provinces = ["p0"];
		const { state, loader } = itemLoader(mapA);
		(wm as any).worldMapLoader = loader;

		await (wm as any).onMessage({
			command: "requestprovinces",
			start: 0,
			end: 1,
		});

		assert.deepStrictEqual(posts, []);
		assert.strictEqual(state.reads, 0);
	});

	it("showing again before the load settles cancels the release and the loader is reused", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const mapA = emptyMap(12);
		(mapA as any).provinces = ["p0"];
		const gate = deferred();
		const { state, loader } = summaryLoader([mapA], [gate]);
		(wm as any).worldMapLoader = loader;

		const settled = (wm as any).onMessage({ command: "loaded", force: true });
		hide(wm);
		show(wm);

		gate.resolve();
		await settled;

		assert.strictEqual((posts[0] as { command: string }).command, "provincemapsummary");
		assert.strictEqual((wm as any).cachedWorldMap, mapA, "the visible settle caches again");
		assert.strictEqual((wm as any).worldMapLoader, loader, "no release ran behind the shown panel");

		await (wm as any).onMessage({
			command: "requestprovinces",
			start: 0,
			end: 1,
		});
		assert.deepStrictEqual(posts[posts.length - 1], {
			command: "provinces",
			data: '["p0"]',
			start: 0,
			end: 1,
		});
		assert.strictEqual((wm as any).worldMapLoader, loader);
		assert.strictEqual(state.loads, 1, "the retained loader's result is reused without a reload");
	});

	it("an older request publishes nothing, and the release waits until both responses are done", async () => {
		const posts: unknown[] = [];
		const olderMap = emptyMap(1);
		const newerMap = emptyMap(2);
		const olderGate = deferred();
		const newerGate = deferred();
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = summaryLoader([olderMap, newerMap], [olderGate, newerGate]);
		(wm as any).worldMapLoader = loader;

		const older = (wm as any).onMessage({ command: "loaded", force: false });
		const newer = (wm as any).onMessage({ command: "loaded", force: true });
		hide(wm);

		newerGate.resolve();
		await newer;

		assert.strictEqual(
			posts.filter((p) => (p as { command: string }).command === "provincemapsummary").length,
			1,
			"only the newer request publishes",
		);
		assert.strictEqual((posts[0] as { data: WorldMapData }).data.width, 2);
		assert.strictEqual((wm as any).cachedWorldMap, newerMap);
		assert.strictEqual((wm as any).worldMapLoader, loader, "no release while the older request is open");

		olderGate.resolve();
		await older;

		assert.strictEqual(
			posts.filter((p) => (p as { command: string }).command === "provincemapsummary").length,
			1,
			"the superseded request publishes nothing",
		);
		assert.strictEqual((wm as any).cachedWorldMap, undefined, "released after both settled");
		assert.notStrictEqual((wm as any).worldMapLoader, loader);
	});

	it("an edit made while an older one is still being compared is not overwritten by it", async () => {
		// Slow to write as JSON, so the older comparison yields many times before it is done.
		const slowProvinces = (terrain: string) => Array.from({ length: 40 }, (_, id) => ({
			toJSON: () => {
				const until = performance.now() + 2;
				while (performance.now() < until) { /* spin */ }
				return { id, terrain };
			},
		}));
		const mapOf = (provinces: unknown[], owner: string) => ({
			...emptyMap(2), provinces, provincesCount: provinces.length, states: [{ id: 0, owner }], statesCount: 1,
		}) as unknown as WorldMapData;
		const edited = slowProvinces("forest");
		const posts: { command: string; data: string; transferId?: number }[] = [];
		const panel = webviewPanel(posts);
		const wm = new WorldMap(panel as any);
		(wm as any).worldMapLoader = summaryLoader(
			[mapOf(slowProvinces("plains"), "GER"), mapOf(edited, "FRA"), mapOf(edited, "POL")], [],
		).loader;
		await (wm as any).onMessage({ command: "loaded", force: false });
		await (wm as any).onMessage({ command: "maploaded", transferId: posts[0]!.transferId });

		let newer: Promise<void> | undefined;
		const post = panel.webview.postMessage;
		panel.webview.postMessage = async (message: any) => {
			if (newer === undefined && message.data === "Comparing changes...") {
				newer = (wm as any).onMessage({ command: "loaded", force: false });
			}
			return await post(message);
		};
		await (wm as any).onMessage({ command: "loaded", force: false });
		await newer;

		const last = (command: string) => JSON.parse(posts.filter((p) => p.command === command).at(-1)!.data);
		assert.deepStrictEqual(last("states"), [{ id: 0, owner: "POL" }]);
		assert.deepStrictEqual(last("provinces")[0], { id: 0, terrain: "forest" }, "the older edit still reaches the page");
	});

	it("a failed load posts one error and caches nothing", async () => {
		const posts: unknown[] = [];
		const quiet = quietErrors();
		try {
			const wm = new WorldMap(webviewPanel(posts) as any);
			const failure = new Error("boom");
			(wm as any).worldMapLoader = {
				load: async () => {
					throw failure;
				},
				shallowForceReload: () => undefined,
				onProgress: () => ({ dispose() {} }),
			};

			await (wm as any).onMessage({ command: "loaded", force: true });

			assert.deepStrictEqual(
				posts,
				[{ command: "error", data: "Failed to load world map: Error: boom." }],
			);
			assert.strictEqual((wm as any).cachedWorldMap, undefined);
			assert.deepStrictEqual(quiet.messages, [[failure]]);
		} finally {
			quiet.restore();
		}
	});

	it("a superseded failure stays quiet while the newer request still publishes", async () => {
		const posts: unknown[] = [];
		const quiet = quietErrors();
		try {
			const olderFailure = new Error("older failed");
			const newerMap = emptyMap(6);
			const olderGate = deferred();
			const newerGate = deferred();
			const wm = new WorldMap(webviewPanel(posts) as any);
			let loadCount = 0;
			(wm as any).worldMapLoader = {
				load: async () => {
					if (loadCount++ === 0) {
						await olderGate.promise;
						throw olderFailure;
					}
					await newerGate.promise;
					return {
						result: newerMap,
						dependencies: ["map/default.map"],
						warnings: [],
					};
				},
				shallowForceReload: () => undefined,
				onProgress: () => ({ dispose() {} }),
			};

			const older = (wm as any).onMessage({ command: "loaded", force: false });
			const newer = (wm as any).onMessage({ command: "loaded", force: true });

			olderGate.resolve();
			await older;
			newerGate.resolve();
			await newer;

			assert.deepStrictEqual(
				posts,
				[
					{
						command: "provincemapsummary",
						data: {
							...newerMap,
							provinces: [],
							states: [],
							countries: [],
							strategicRegions: [],
							supplyAreas: [],
							railways: [],
							supplyNodes: [],
						},
					},
				],
			);
			assert.strictEqual((wm as any).cachedWorldMap, newerMap);
			assert.deepStrictEqual(quiet.messages, [[olderFailure]]);
		} finally {
			quiet.restore();
		}
	});

	it("disposing drops the cached map and the loader at once", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = summaryLoader([emptyMap(5)], []);
		(wm as any).worldMapLoader = loader;
		await (wm as any).onMessage({ command: "loaded", force: true });
		assert.ok((wm as any).cachedWorldMap);

		(wm as any).dispose();

		assert.strictEqual((wm as any).panel, undefined);
		assert.strictEqual((wm as any).cachedWorldMap, undefined);
		assert.notStrictEqual((wm as any).worldMapLoader, loader);
	});

	it("a load settling after disposal caches nothing and its loader is released once it ends", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const mapA = emptyMap(8);
		const gate = deferred();
		const { loader } = summaryLoader([mapA], [gate]);
		(wm as any).worldMapLoader = loader;

		const settled = (wm as any).onMessage({ command: "loaded", force: true });
		(wm as any).dispose();

		assert.strictEqual((wm as any).worldMapLoader, loader, "the loader stays while its request is open");

		gate.resolve();
		await settled;

		assert.deepStrictEqual(posts, [], "a disposed panel is answered with nothing");
		assert.strictEqual((wm as any).cachedWorldMap, undefined, "a disposed settle caches nothing");
		assert.notStrictEqual((wm as any).worldMapLoader, loader, "the loader is released after the settle");
	});

	it("the release waits for an in-flight response post before dropping the loader", async () => {
		const posts: unknown[] = [];
		const postGate = deferred();
		const wm = new WorldMap(webviewPanel(posts, postGate) as any);
		const loadGate = deferred();
		const { loader } = summaryLoader([emptyMap(6)], [loadGate]);
		(wm as any).worldMapLoader = loader;

		const settled = (wm as any).onMessage({ command: "loaded", force: true });
		hide(wm);

		loadGate.resolve();
		await new Promise((resolve) => setImmediate(resolve));

		assert.strictEqual((posts[0] as { command: string }).command, "provincemapsummary");
		assert.strictEqual((posts[0] as { data: WorldMapData }).data.width, 6);
		assert.strictEqual((wm as any).worldMapLoader, loader, "the loader outlives its pending post");

		postGate.resolve();
		await settled;

		assert.notStrictEqual((wm as any).worldMapLoader, loader, "released once the post finished");
		assert.strictEqual((wm as any).cachedWorldMap, undefined);
	});

	it("sends a full summary with matching geometry and warnings after a river-only change", async () => {
		const before = emptyMap(1);
		const after = emptyMap(1);
		before.rivers = [{ colors: { 0: 1 }, ends: [0], boundingBox: { x: 0, y: 0, w: 1, h: 1 } }];
		after.rivers = [{ ...before.rivers[0]!, colors: { 0: 2 } }];
		after.warnings = [{ text: "river changed", source: [{ type: "river", index: 0, name: "river" }], relatedFiles: [] }];
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		(wm as any).worldMapLoader = summaryLoader([before, after], []).loader;

		await (wm as any).onMessage({ command: "loaded", force: false });
		posts.length = 0;
		await (wm as any).onMessage({ command: "loaded", force: false });

		assert.deepStrictEqual(posts.map((post) => (post as { command: string }).command), ["progress", "provincemapsummary"]);
		const summary = posts[1] as { command: string; data: WorldMapData };
		assert.strictEqual(summary.command, "provincemapsummary");
		assert.deepStrictEqual(summary.data.rivers, after.rivers);
		assert.deepStrictEqual(summary.data.warnings, after.warnings);
		wm.dispose();
	});

	it("answering every item command from its own field of the loaded map", async () => {
		const map = emptyMap(1);
		(map as any).provinces = ["province"];
		(map as any).states = ["state"];
		(map as any).countries = ["country"];
		(map as any).strategicRegions = ["strategicregion"];
		(map as any).supplyAreas = ["supplyarea"];
		(map as any).railways = ["railway"];
		(map as any).supplyNodes = ["supplynode"];
		const cases = [
			["requestprovinces", "province", "provinces"],
			["requeststates", "state", "states"],
			["requestcountries", "country", "countries"],
			["requeststrategicregions", "strategicregion", "strategicregions"],
			["requestsupplyareas", "supplyarea", "supplyareas"],
			["requestrailways", "railway", "railways"],
			["requestsupplynodes", "supplynode", "supplynodes"],
		] as const;

		for (const [command, value, posted] of cases) {
			const posts: unknown[] = [];
			const wm = new WorldMap(webviewPanel(posts) as any);
			const { loader } = itemLoader(map);
			(wm as any).worldMapLoader = loader;

			await (wm as any).onMessage({ command, start: 0, end: 1 });

			assert.deepStrictEqual(posts, [
				{ command: posted, data: JSON.stringify([value]), start: 0, end: 1 },
			]);
			assert.strictEqual((wm as any).worldMapLoader, loader, "nothing releases behind a visible panel");
		}
	});
});

// Issue #739: the supply-area flag reaches the page as one script value, so an open panel could
// not follow a change of mdHoi4Utilities.enableSupplyArea.
describe("previewdef/worldmap/WorldMap supply-area flag", () => {
	// The loader re-reads the setting on every load, so a stub load reads the same mutable
	// configuration the test flips.
	let configuration: Record<string, unknown>;

	beforeEach(() => {
		configuration = { enableSupplyArea: false };
		handOver({
			Disposable: {
				from: () => ({ dispose: () => undefined }),
			},
			window: {
				createOutputChannel: () => ({
					appendLine: () => undefined,
					dispose: () => undefined,
				}),
			},
			workspace: {
				getConfiguration: () => configuration,
			},
		} as any);
	});

	// Counts high enough that only a flag the loader honored can have produced them.
	function supplyAreaMap(count: number): WorldMapData {
		const map = emptyMap(4);
		map.supplyAreasCount = count;
		if (count > 0) {
			map.supplyAreas = ["supplyarea" as unknown as never];
		}
		return map;
	}

	// Emulates the real loader's reload queue: loadImpl consumes the queued reload at its start,
	// while a call that joins an in-flight load shares its result without consuming anything.
	function reloadLoader(maps: WorldMapData[], joinsInFlight: boolean, gate?: Deferred) {
		const state = { loads: 0, shallowForceReloads: 0 };
		let pending = false;
		const loader = {
			load: async () => {
				const call = state.loads++;
				if (gate && call === 0) {
					await gate.promise;
				}
				if (joinsInFlight && call === 1) {
					// Joining the load already in flight: its result, and the queue it queued
					// untouched for the next run.
					return {
						result: maps[0],
						dependencies: ["map/default.map"],
						warnings: [],
					};
				}
				pending = false;
				return {
					result: maps[Math.min(call, maps.length - 1)],
					dependencies: ["map/default.map"],
					warnings: [],
				};
			},
			getWorldMap: async () => maps[maps.length - 1],
			shallowForceReload: () => {
				state.shallowForceReloads++;
				pending = true;
			},
			isShallowReloadPending: () => pending,
			onProgress: () => ({ dispose() {} }),
		};
		return { state, loader: loader as unknown as WorldMap["worldMapLoader"] };
	}

	it("a setting change on an open panel pushes the new flag and reloads the data in one pass", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { state, loader } = reloadLoader([
			supplyAreaMap(0),
			supplyAreaMap(2),
		], false);
		(wm as any).worldMapLoader = loader;

		await (wm as any).onMessage({ command: "loaded", force: false });
		assert.deepStrictEqual(
			posts.filter((p) => (p as { command: string }).command === "enablesupplyarea"),
			[],
			"the page opened with the flag already in its HTML",
		);

		posts.length = 0;
		configuration.enableSupplyArea = true;
		await (wm as any).onEnableSupplyAreaChanged();

		assert.deepStrictEqual(
			posts.map((p) => (p as { command: string }).command),
			["enablesupplyarea", "progress", "provincemapsummary"],
		);
		const flag = posts[0] as { command: string; data: boolean };
		assert.strictEqual(flag.data, true);
		const summary = posts[2] as { command: string; data: WorldMapData };
		assert.strictEqual(summary.data.supplyAreasCount, 2);
		assert.strictEqual(state.loads, 2, "one reload picked the new mode up");
		assert.strictEqual(state.shallowForceReloads, 2);
	});

	it("a setting change that lands on a load still reading the old value gets one more pass", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const gate = deferred();
		const { state, loader } = reloadLoader([
			supplyAreaMap(0),
			supplyAreaMap(0),
			supplyAreaMap(2),
		], true, gate);
		(wm as any).worldMapLoader = loader;

		const initial = (wm as any).onMessage({ command: "loaded", force: false });
		configuration.enableSupplyArea = true;
		const changed = (wm as any).onEnableSupplyAreaChanged();

		await changed;
		gate.resolve();
		await initial;

		assert.deepStrictEqual(
			posts.map((p) => (p as { command: string }).command),
			["enablesupplyarea", "provincemapsummary", "progress", "provincemapsummary"],
			"the joined send still published, and the queued mode followed it",
		);
		const finalSummary = posts[posts.length - 1] as {
			command: string;
			data: WorldMapData;
		};
		assert.strictEqual(finalSummary.data.supplyAreasCount, 2);
		assert.strictEqual(state.loads, 3);
	});

	it("a manual refresh after the setting changed applies the new flag before the reload", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = reloadLoader([
			supplyAreaMap(0),
			supplyAreaMap(2),
		], false);
		(wm as any).worldMapLoader = loader;
		// The page rendered while the flag was off; a hidden-panel reload hands it the stale HTML.
		await (wm as any).onMessage({ command: "loaded", force: false });
		posts.length = 0;

		configuration.enableSupplyArea = true;
		await (wm as any).onMessage({ command: "loaded", force: true });

		assert.deepStrictEqual(
			posts.map((p) => (p as { command: string }).command),
			["enablesupplyarea", "provincemapsummary"],
			"controls and payload leave the refresh in the same mode",
		);
		const summary = posts[1] as { command: string; data: WorldMapData };
		assert.strictEqual(summary.data.supplyAreasCount, 2);
	});

	it("a reload with the flag unchanged pushes nothing", async () => {
		const posts: unknown[] = [];
		const wm = new WorldMap(webviewPanel(posts) as any);
		const { loader } = reloadLoader([supplyAreaMap(0), supplyAreaMap(0)], false);
		(wm as any).worldMapLoader = loader;

		await (wm as any).onMessage({ command: "loaded", force: false });
		await (wm as any).onMessage({ command: "loaded", force: true });

		assert.deepStrictEqual(
			posts.filter((p) => (p as { command: string }).command === "enablesupplyarea"),
			[],
		);
		assert.deepStrictEqual(
			posts.filter((p) => (p as { command: string }).command === "provincemapsummary").length,
			2,
		);
	});

	it("a setting change with no open panel does nothing", async () => {
		const wm = new WorldMap(webviewPanel([]) as any);
		(wm as any).panel = undefined;

		await (wm as any).onEnableSupplyAreaChanged();

		assert.strictEqual((wm as any).supplyAreaFlagKnownToWebview, false);
		configuration.enableSupplyArea = true;
		await (wm as any).onEnableSupplyAreaChanged();
		assert.strictEqual((wm as any).supplyAreaFlagKnownToWebview, false, "a panel-less push stays unapplied");
	});
});
// Issue #1064: an edit made while the tab is hidden has to reach the page when the tab comes back.
describe("previewdef/worldmap/WorldMap edits while hidden", () => {
	const stateFile = "history/states/1-State.txt";
	const otherStateFile = "history/states/2-State.txt";

	// The files on disk as one number, which a load reads as it starts. The next load then waits on
	// `gate`, and throws when `fail` is set.
	let disk: { width: number; loads: number; gate?: Deferred; fail: boolean; force?: boolean; warning?: string; statesCount?: number };

	// On the real base class, so a load asked for while another runs joins it.
	class DiskLoader extends Loader<WorldMapData> {
		private queued = false;

		protected override async shouldReloadImpl() {
			return this.queued;
		}

		protected async loadImpl(session: LoaderSession) {
			this.queued = false;
			disk.loads++;
			disk.force = session.force;
			const result = emptyMap(disk.width);
			result.statesCount = disk.statesCount ?? 0;
			if (disk.warning) {
				result.warnings = [{ text: disk.warning, source: [], relatedFiles: [] }];
			}
			const { gate, fail } = disk;
			disk.gate = undefined;
			await gate?.promise;
			if (fail) {
				throw new Error("boom");
			}
			return { result, dependencies: [stateFile, otherStateFile] };
		}

		shallowForceReload() {
			this.queued = true;
		}

		isShallowReloadPending() {
			return this.queued;
		}
	}

	beforeEach(() => {
		disk = { width: 1, loads: 0, fail: false };
		mock.timers.enable({ apis: ["setTimeout", "Date"] });
		handOver({
			Disposable: {
				from: () => ({ dispose: () => undefined }),
			},
			window: {
				createOutputChannel: () => ({
					appendLine: () => undefined,
					dispose: () => undefined,
				}),
			},
			workspace: {
				getConfiguration: () => ({ enableSupplyArea: false }),
			},
		} as any);
	});

	afterEach(() => mock.timers.reset());

	// Lets every send that is not waiting on a gate finish.
	const settle = () => new Promise((resolve) => setImmediate(resolve));

	function createMap(retainContextWhenHidden = true) {
		const posts: { command: string; data?: any; transferId?: number }[] = [];
		let receive!: (message: unknown) => Promise<void>;
		let viewStateChanged!: () => void;
		const basePanel = webviewPanel(posts);
		const panel = {
			...basePanel,
			options: { retainContextWhenHidden },
			webview: {
				...basePanel.webview,
				onDidReceiveMessage(listener: typeof receive) {
					receive = listener;
					return { dispose() {} };
				},
			},
			onDidChangeViewState(listener: typeof viewStateChanged) {
				viewStateChanged = listener;
				return { dispose() {} };
			},
		};
		const wm = new WorldMap(panel as any);
		// A release installs a fresh loader, as it does outside the tests.
		let loader = new DiskLoader();
		Object.defineProperty(wm, "worldMapLoader", {
			get: () => loader,
			set: () => {
				loader = new DiskLoader();
			},
		});
		wm.initialize();
		const pageAsks = (force = false) => receive({ command: "loaded", force });
		const setVisible = (visible: boolean) => {
			panel.visible = visible;
			viewStateChanged();
		};
		// The width of every map sent to the page so far.
		const sent = () => posts.filter((p) => p.command === "provincemapsummary").map((p) => p.data.width);
		const lastTransfer = () => posts.filter(p => p.command === "provincemapsummary").at(-1)?.transferId;
		return { wm, panel, posts, pageAsks, setVisible, sent, receive, lastTransfer };
	}

	// A map whose page has asked for it once and been sent width 1.
	async function openMap(retainContextWhenHidden = true) {
		const map = createMap(retainContextWhenHidden);
		await map.pageAsks();
		return map;
	}

	function change(wm: WorldMap, file = stateFile): void {
		wm.onDocumentChange({ toString: () => `file:///mod/${file}` } as any);
	}

	// An edit whose debounce has run out.
	async function save(wm: WorldMap, width: number, file = stateFile): Promise<void> {
		disk.width = width;
		change(wm, file);
		mock.timers.tick(1000);
		await settle();
	}

	async function comeBack(wm: WorldMap): Promise<void> {
		show(wm);
		await settle();
	}

	// Comes back and leaves the reload that starts waiting, with the files already read.
	async function startReload(wm: WorldMap): Promise<Deferred> {
		const gate = deferred();
		disk.gate = gate;
		await comeBack(wm);
		return gate;
	}

	it("an edit before the first load discovers a dependency still reaches the page", async () => {
		const { wm, pageAsks, setVisible, sent } = createMap();
		const gate = deferred();
		disk.gate = gate;
		const first = pageAsks();
		await settle();
		setVisible(false);
		await save(wm, 2);
		setVisible(true);

		gate.resolve();
		await first;

		assert.deepStrictEqual(sent(), [2]);
		assert.strictEqual(disk.loads, 2);
	});

	it("an unrelated edit before the first load does not cause a second load", async () => {
		const { wm, pageAsks, sent } = createMap();
		const gate = deferred();
		disk.gate = gate;
		const first = pageAsks();
		await settle();
		await save(wm, 1, "common/ideas/ideas.txt");

		gate.resolve();
		await first;

		assert.deepStrictEqual(sent(), [1]);
		assert.strictEqual(disk.loads, 1);
	});

	it("an edit made while hidden is sent once when the tab comes back", async () => {
		const { wm, sent } = await openMap();

		hide(wm);
		await save(wm, 2);
		assert.strictEqual(disk.loads, 1, "nothing is loaded for a hidden tab");

		await comeBack(wm);
		assert.deepStrictEqual(sent(), [1, 2]);

		// A change of focus, then a second trip away and back.
		await comeBack(wm);
		hide(wm);
		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(disk.loads, 2);
	});

	it("several edits missed while hidden cause one reload", async () => {
		const { wm, sent } = await openMap();

		hide(wm);
		await save(wm, 2);
		await save(wm, 3, otherStateFile);
		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1, 3]);
		assert.strictEqual(disk.loads, 2);
	});

	it("coming back reloads nothing when no file the map uses changed", async () => {
		const { wm, sent } = await openMap();

		hide(wm);
		await comeBack(wm);
		hide(wm);
		await save(wm, 2, "common/ideas/ideas.txt");
		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1]);
		assert.strictEqual(disk.loads, 1);
	});

	it("an edit already shown while visible is not loaded again on return", async () => {
		const { wm, sent } = await openMap();

		await save(wm, 2);
		hide(wm);
		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(disk.loads, 2);
	});

	it("an edit whose debounce ends after the tab was hidden is remembered", async () => {
		const { wm, sent } = await openMap();

		disk.width = 2;
		change(wm);
		hide(wm);
		mock.timers.tick(1000);
		await settle();
		assert.strictEqual(disk.loads, 1);

		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1, 2]);
	});

	it("hiding again during the reload keeps the edit for the next return", async () => {
		const { wm, sent } = await openMap();
		hide(wm);
		await save(wm, 2);

		const gate = await startReload(wm);
		hide(wm);
		gate.resolve();
		await settle();
		assert.deepStrictEqual(sent(), [1], "a hidden page is not sent the map");

		await comeBack(wm);

		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(disk.loads, 3);
	});

	it("hiding and showing again during the reload sends the map once", async () => {
		const { wm, sent } = await openMap();
		hide(wm);
		await save(wm, 2);

		const gate = await startReload(wm);
		hide(wm);
		show(wm);
		gate.resolve();
		await settle();
		assert.deepStrictEqual(sent(), [1, 2]);

		const loads = disk.loads;
		hide(wm);
		await comeBack(wm);

		assert.strictEqual(disk.loads, loads, "the edit no longer counts as missed");
	});

	it("an edit missed during a reload is not lost to the load it joins", async () => {
		const { wm, sent } = await openMap();
		hide(wm);
		await save(wm, 2);

		const gate = await startReload(wm);
		hide(wm);
		await save(wm, 3);
		show(wm);
		gate.resolve();
		await settle();

		assert.strictEqual(sent().at(-1), 3);
	});

	it("an edit that joins an older load is sent again on the next return", async () => {
		const { wm, sent } = await openMap();
		const gate = deferred();
		disk.gate = gate;

		await save(wm, 2);
		await save(wm, 3);
		gate.resolve();
		await settle();
		hide(wm);
		await comeBack(wm);

		assert.strictEqual(sent().at(-1), 3);
	});

	it("changes compared while the tab was being hidden are still sent, and not loaded again", async () => {
		const { wm, posts } = await openMap();
		const webview = wm.panel!.webview as any;
		const post = webview.postMessage;
		webview.postMessage = async (message: any) => {
			if (message.data === "Comparing changes...") {
				hide(wm);
			}
			return post(message);
		};

		disk.warning = "changed while comparing";
		await save(wm, 1);
		await comeBack(wm);

		assert.deepStrictEqual(
			JSON.parse(posts.find((message) => message.command === "warnings")!.data),
			[{ text: disk.warning, source: [], relatedFiles: [] }],
		);
		assert.strictEqual(disk.loads, 2);
	});

	it("an undelivered summary leaves the edit pending for the next return", async () => {
		const { wm, panel, setVisible, sent } = await openMap();
		const post = panel.webview.postMessage;
		panel.webview.postMessage = async (message: any) => {
			if (message.command === "provincemapsummary") {
				panel.webview.postMessage = post;
				setVisible(false);
				return false;
			}
			return post(message);
		};
		setVisible(false);
		await save(wm, 2);
		setVisible(true);
		await settle();
		assert.deepStrictEqual(sent(), [1]);
		assert.strictEqual(disk.loads, 2);

		setVisible(true);
		await settle();

		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(disk.loads, 3);
	});

	function requestStates(transferId: number | undefined) {
		assert.notStrictEqual(transferId, undefined);
		return { command: "requeststates", start: 0, end: 1, transferId };
	}

	it("restarts an interrupted transfer once and ignores its slices while hidden or superseded", async () => {
		const { wm, posts, setVisible, receive, lastTransfer, sent } = await openMap();
		const displayedWidth = () => wm["cachedWorldMap"]?.width;
		setVisible(false);
		disk.statesCount = 1;
		await save(wm, 2);
		setVisible(true);
		await settle();
		const interrupted = lastTransfer();
		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(displayedWidth(), undefined);

		setVisible(false);
		const messagesBefore = posts.length;
		await receive(requestStates(interrupted));
		await receive(requestStates(interrupted));
		assert.strictEqual(posts.length, messagesBefore);
		assert.strictEqual(disk.loads, 2);

		setVisible(true);
		await settle();
		const replacement = lastTransfer();
		assert.notStrictEqual(replacement, interrupted);
		await receive({ command: "maploaded", transferId: interrupted });
		await receive(requestStates(interrupted));
		assert.strictEqual(displayedWidth(), undefined);
		assert.strictEqual(posts.filter(post => post.command === "states").length, 0);

		await receive(requestStates(replacement));
		assert.strictEqual(posts.at(-1)?.transferId, replacement);
		assert.strictEqual(posts.at(-1)?.command, "states");
		await receive({ command: "maploaded", transferId: replacement });
		assert.strictEqual(displayedWidth(), 2);
		setVisible(false);
		setVisible(true);
		await settle();
		assert.deepStrictEqual(sent(), [1, 2, 2]);
		assert.strictEqual(disk.loads, 3);
	});

	for (const rejects of [false, true]) {
		it(`keeps the current transfer pending after a ${rejects ? "rejected" : "false"} slice post`, async () => {
			const quiet = quietErrors();
			try {
				disk.statesCount = 1;
				const { panel, setVisible, receive, lastTransfer, sent } = await openMap();
				const failed = lastTransfer();
				const post = panel.webview.postMessage;
				panel.webview.postMessage = async (message: any) => {
					if (message.command === "states") {
						panel.webview.postMessage = post;
						if (rejects) {
							throw new Error("slice not posted");
						}
						return false;
					}
					return post(message);
				};
				await receive(requestStates(failed));
				await receive(requestStates(failed));
				setVisible(false);
				setVisible(true);
				await settle();
				assert.deepStrictEqual(sent(), [1, 1]);
				assert.notStrictEqual(lastTransfer(), failed);
				assert.strictEqual(disk.loads, 2);
			} finally {
				quiet.restore();
			}
		});
	}

	it("lets an old post fail after a quick hide and show without cancelling the replacement", async () => {
		disk.statesCount = 1;
		const { panel, posts, setVisible, receive, lastTransfer } = await openMap();
		const first = lastTransfer();
		const post = panel.webview.postMessage;
		panel.webview.postMessage = async (message: any) => {
			if (message.command === "states" && message.transferId === first) {
				setVisible(false);
				setVisible(true);
				await settle();
				throw new Error("obsolete");
			}
			return post(message);
		};
		await receive(requestStates(first));
		const replacement = lastTransfer();
		assert.notStrictEqual(replacement, first);
		await receive(requestStates(replacement));
		assert.strictEqual(posts.at(-1)?.transferId, replacement);
		assert.ok(posts.every(post => post.command !== "error"));
	});

	it("an undelivered difference leaves the edit pending for the next return", async () => {
		const { wm, panel, posts, setVisible, sent } = await openMap();
		const post = panel.webview.postMessage;
		panel.webview.postMessage = async (message: any) => {
			if (message.data === "Comparing changes...") {
				setVisible(false);
			}
			if (message.command === "warnings") {
				return false;
			}
			return post(message);
		};
		disk.warning = "undelivered";
		await save(wm, 1);
		assert.deepStrictEqual(sent(), [1]);

		setVisible(true);
		await settle();

		assert.deepStrictEqual(sent(), [1, 1]);
		assert.deepStrictEqual(posts.at(-1)!.data.warnings, [
			{ text: disk.warning, source: [], relatedFiles: [] },
		]);
		assert.strictEqual(disk.loads, 3);
	});

	it("a failed reload is retried on the next return, not on a change of focus", async () => {
		const quiet = quietErrors();
		try {
			const { wm, posts, sent } = await openMap();
			hide(wm);
			await save(wm, 2);
			disk.fail = true;

			await comeBack(wm);
			await comeBack(wm);
			assert.strictEqual(disk.loads, 2);
			assert.strictEqual(posts.at(-1)!.command, "error");

			disk.fail = false;
			hide(wm);
			await comeBack(wm);

			assert.deepStrictEqual(sent(), [1, 2]);
		} finally {
			quiet.restore();
		}
	});

	it("a page that is not retained is left to ask for the map itself", async () => {
		const { wm, pageAsks, sent } = await openMap(false);

		hide(wm);
		await save(wm, 2);
		await comeBack(wm);
		assert.strictEqual(disk.loads, 1, "showing the tab loads nothing by itself");

		await pageAsks();

		assert.deepStrictEqual(sent(), [1, 2]);
		assert.strictEqual(disk.loads, 2);
	});

	it("a restored page gets a summary after a post to the discarded page succeeds", async () => {
		const { wm, panel, pageAsks, setVisible, sent } = await openMap(false);
		const gate = deferred();
		const post = panel.webview.postMessage;
		panel.webview.postMessage = async (message: any) => {
			if (message.command === "provincemapsummary") {
				panel.webview.postMessage = post;
				await gate.promise;
			}
			return post(message);
		};
		await save(wm, 2);
		assert.deepStrictEqual(sent(), [1]);
		setVisible(false);
		setVisible(true);
		gate.resolve();
		await settle();
		assert.deepStrictEqual(sent(), [1, 2]);

		await pageAsks();

		assert.deepStrictEqual(sent(), [1, 2, 2]);
		assert.strictEqual(disk.force, false);
	});

	for (const force of [false, true]) {
		it(`a restored page gets the latest map when it joins an older load with force=${force}`, async () => {
			const { wm, pageAsks, setVisible, sent } = await openMap(false);
			const gate = deferred();
			disk.gate = gate;
			await save(wm, 2);
			setVisible(false);
			await save(wm, 3);
			setVisible(true);
			const restored = pageAsks(force);
			await settle();

			gate.resolve();
			await restored;

			assert.deepStrictEqual(sent(), [1, 3]);
			assert.strictEqual(disk.loads, 3);
			assert.strictEqual(disk.force, force);
		});
	}

	it("disposing the panel drops a missed edit and a pending one", async () => {
		const { wm, sent } = await openMap();
		hide(wm);
		await save(wm, 2);

		change(wm);
		wm.dispose();
		mock.timers.tick(1000);
		await settle();

		assert.deepStrictEqual(sent(), [1]);
		assert.strictEqual(disk.loads, 1);
	});

	it("disposing the panel during the reload sends nothing", async () => {
		const { wm, sent } = await openMap();
		hide(wm);
		await save(wm, 2);

		const gate = await startReload(wm);
		wm.dispose();
		gate.resolve();
		await settle();

		assert.deepStrictEqual(sent(), [1]);
		assert.strictEqual(disk.loads, 2);
	});
});
