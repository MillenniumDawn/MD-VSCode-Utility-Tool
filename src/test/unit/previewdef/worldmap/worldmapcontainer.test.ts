import * as assert from "assert";
import { WorldMapContainer } from "../../../../previewdef/worldmap/worldmapcontainer";
import { WorldMap } from "../../../../previewdef/worldmap/worldmap";
import { WorldMapData } from "../../../../previewdef/worldmap/definitions";
import { __resetIndexProgressForTests, isIndexingStopped, withIndexProgress } from "../../../../util/indexBuild";
import { handOver } from "../../host";

function supplyAreaMap(count: number): WorldMapData {
	const map = {
		width: 4,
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
	map.supplyAreasCount = count;
	if (count > 0) {
		map.supplyAreas = ["supplyarea" as unknown as never];
	}
	return map;
}

function webviewPanel(posts: unknown[]): unknown {
	return {
		webview: {
			postMessage: async (message: unknown) => {
				posts.push(message);
				return true;
			},
		},
		visible: true,
	};
}

// A loader stand-in whose loads re-read the configuration the way the real one does.
function summaryLoader(configuration: Record<string, unknown>) {
	const loader = {
		load: async () => ({
			result: supplyAreaMap(configuration.enableSupplyArea ? 2 : 0),
			dependencies: ["map/default.map"],
			warnings: [],
		}),
		getWorldMap: async () => supplyAreaMap(configuration.enableSupplyArea ? 2 : 0),
		shallowForceReload: () => undefined,
		isShallowReloadPending: () => false,
		onProgress: () => ({ dispose() {} }),
	};
	return loader as unknown as WorldMap["worldMapLoader"];
}

// microtasks through one macro task: the container's handler chain must have settled.
async function settle(): Promise<void> {
	for (let i = 0; i < 10; i++) {
		await new Promise((resolve) => setImmediate(resolve));
	}
}

// Issue #739: the configuration listener lives on the container, not on a PreviewBase, because
// the world map is its own panel.
describe("previewdef/worldmap/WorldMapContainer configuration listener", () => {
	const configurationChangeHandlers: ((e: { affectsConfiguration(section: string): boolean }) => void)[] = [];
	let disposed: number = 0;
	let configuration: Record<string, unknown>;

	beforeEach(() => {
		configurationChangeHandlers.length = 0;
		disposed = 0;
		configuration = { enableSupplyArea: false };
		handOver({
			Disposable: {
				from: (...disposables: { dispose(): void }[]) => ({
					dispose: () => {
						for (const d of disposables) {
							d.dispose();
						}
					},
				}),
			},
			commands: {
				registerCommand: () => ({ dispose: () => undefined }),
			},
			window: {
				registerWebviewPanelSerializer: () => ({ dispose: () => undefined }),
			},
			workspace: {
				getConfiguration: () => configuration,
				onDidCloseTextDocument: () => ({ dispose: () => undefined }),
				onDidChangeTextDocument: () => ({ dispose: () => undefined }),
					onDidChangeConfiguration: (
						handler: (e: { affectsConfiguration(section: string): boolean }) => void,
					) => {
						configurationChangeHandlers.push(handler);
						return {
							dispose: () => {
								disposed++;
							},
						};
					},
			},
		} as any);
	});

	function openMapPanel(posts: unknown[]): WorldMap {
		const worldMap = new WorldMap(webviewPanel(posts) as any);
		(worldMap as any).worldMapLoader = summaryLoader(configuration);
		return worldMap;
	}

	it("a supply-area setting change on an open panel re-reads the setting and pushes the new mode", async () => {
		const posts: unknown[] = [];
		const container = new WorldMapContainer();
		container.register();
		(container as any).worldMap = openMapPanel(posts);

		configuration.enableSupplyArea = true;
		configurationChangeHandlers[0]!({
			affectsConfiguration: (section: string) =>
				section === "mdHoi4Utilities.enableSupplyArea",
		});
		await settle();

		assert.deepStrictEqual(
			posts.map((p) => (p as { command: string }).command),
			["enablesupplyarea", "provincemapsummary"],
			"the flag reached the page, then the reloaded data",
		);
		const flag = posts[0] as { command: string; data: boolean };
		assert.strictEqual(flag.data, true);
		const summary = posts[1] as { command: string; data: WorldMapData };
		assert.strictEqual(summary.data.supplyAreasCount, 2);
	});

	it("a change to another setting leaves the panel alone", async () => {
		const posts: unknown[] = [];
		const container = new WorldMapContainer();
		container.register();
		(container as any).worldMap = openMapPanel(posts);

		configuration.enableSupplyArea = true;
		configurationChangeHandlers[0]!({
			affectsConfiguration: (section: string) =>
				section === "mdHoi4Utilities.modFile",
		});
		await settle();

		assert.deepStrictEqual(posts, []);
	});

	it("a supply-area setting change with no open panel does nothing", async () => {
		const container = new WorldMapContainer();
		container.register();

		assert.doesNotThrow(() => {
			configurationChangeHandlers[0]!({
				affectsConfiguration: (section: string) =>
					section === "mdHoi4Utilities.enableSupplyArea",
			});
		});
		await settle();
	});

	it("the configuration listener is disposed with the container", () => {
		const container = new WorldMapContainer();
		const registration = container.register();

		assert.strictEqual(configurationChangeHandlers.length, 1);
		registration.dispose();
		assert.strictEqual(disposed, 1, "the container's registration disposed the listener");
	});
});

// Issue #1064: a close counts as a change to the map, which a hidden one remembers and reloads for.
describe("previewdef/worldmap/WorldMapContainer closed documents", () => {
	const stateFile = "file:///mod/history/states/1-State.txt";
	const document = { uri: { toString: () => stateFile } };
	let forwarded: string[];
	let stats: number;
	let onDisk: boolean;
	let container: any;

	beforeEach(() => {
		forwarded = [];
		stats = 0;
		onDisk = true;
		handOver({
			FileType: { File: 1 },
			workspace: {
				fs: {
					stat: async () => {
						stats++;
						if (!onDisk) {
							throw new Error("no such file");
						}
						return { type: 1 };
					},
				},
			},
		} as any);
		container = new WorldMapContainer();
		container.worldMap = {
			onDocumentChange: (uri: { toString(): string }) => forwarded.push(uri.toString()),
		};
	});

	it("closing a file that was only read changes nothing", async () => {
		await container.onCloseTextDocument(document);

		assert.deepStrictEqual(forwarded, []);
	});

	it("does not check the filesystem on close when no map is open", async () => {
		container.worldMap = undefined;
		await container.onCloseTextDocument(document);
		assert.strictEqual(stats, 0);
	});

	it("closing a changed file forwards the close, once", async () => {
		container.onChangeTextDocument({ document });
		forwarded.length = 0;

		await container.onCloseTextDocument(document);
		assert.deepStrictEqual(forwarded, [stateFile], "its edits may have been discarded");

		await container.onCloseTextDocument(document);
		assert.deepStrictEqual(forwarded, [stateFile], "reopened and only read");
	});

	it("closing a file that is gone from disk forwards the close", async () => {
		onDisk = false;

		await container.onCloseTextDocument(document);

		assert.deepStrictEqual(forwarded, [stateFile]);
	});
});

describe("previewdef/worldmap/WorldMapContainer after indexing was cancelled", () => {
	beforeEach(async () => {
		handOver({
			ProgressLocation: { Notification: 15 },
			window: {
				withProgress: (_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: true }),
			},
			workspace: { getConfiguration: () => ({}), textDocuments: [] },
		} as any);
		await withIndexProgress("Building...", () => Promise.resolve());
		assert.strictEqual(isIndexingStopped(), true);
	});

	afterEach(() => __resetIndexProgressForTests());

	it("starts it again when the map is opened", async () => {
		const container = new WorldMapContainer();
		(container as any).worldMap = { panel: { reveal: () => undefined } };
		await container.openPreview();
		assert.strictEqual(isIndexingStopped(), false);
	});

	it("starts it again on the map's Refresh, not when its page loads", async () => {
		const worldMap = new WorldMap(webviewPanel([]) as any);
		(worldMap as any).worldMapLoader = summaryLoader({});
		await (worldMap as any).onMessage({ command: "loaded", force: false });
		assert.strictEqual(isIndexingStopped(), true);
		await (worldMap as any).onMessage({ command: "loaded", force: true });
		assert.strictEqual(isIndexingStopped(), false);
	});
});
