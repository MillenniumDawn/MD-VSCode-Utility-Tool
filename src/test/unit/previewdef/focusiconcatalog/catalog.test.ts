import * as assert from "assert";
import { mock } from "node:test";
import * as loader from "../../../../previewdef/focusiconcatalog/loader";
import * as fileloader from "../../../../util/fileloader";
import { Logger } from "../../../../util/logger";
import { FocusIconCatalog } from "../../../../previewdef/focusiconcatalog/catalog";
import { deferred, settle } from "../../async";
import { handOver } from "../../host";

const icons: loader.CatalogIcon[] = [
	{ name: "GFX_goal_a", gfxFile: "interface/goals.gfx", texture: "a.dds", source: "vanilla", frames: 1, shine: false, start: 10, end: 20 },
	{ name: "GFX_goal_missing", gfxFile: "interface/goals.gfx", texture: "missing.dds", source: "vanilla", frames: 1, shine: false },
];

function panel(posts: any[]) {
	return {
		webview: {
			html: "",
			cspSource: "",
			asWebviewUri: (uri: unknown) => uri,
			postMessage: async (message: unknown) => {
				posts.push(message);
				return true;
			},
			onDidReceiveMessage: () => ({ dispose: () => undefined }),
		},
	} as any;
}

describe("previewdef/focusiconcatalog/catalog", () => {
	const posts: any[] = [];
	const clipboard: string[] = [];
	const statusMessages: string[] = [];
	const opened: { document: unknown; options: any }[] = [];
	const warnings: { message: string; actions: string[] }[] = [];
	let warningChoice: string | undefined;
	let loads: number;
	let failLoad: Error | undefined;
	let failCopy: Error | undefined;
	let failOpen: Error | undefined;
	let failShow: Error | undefined;
	let copying: Promise<void> | undefined;
	let catalog: FocusIconCatalog;

	beforeEach(() => {
		posts.length = 0;
		clipboard.length = 0;
		statusMessages.length = 0;
		opened.length = 0;
		warnings.length = 0;
		warningChoice = undefined;
		loads = 0;
		failLoad = undefined;
		failCopy = undefined;
		failOpen = undefined;
		failShow = undefined;
		copying = undefined;
		handOver({
			env: { clipboard: { writeText: async (text: string) => {
				await copying;
				if (failCopy) {
					throw failCopy;
				}
				clipboard.push(text);
			} } },
			window: {
				createOutputChannel: (() => ({ appendLine: () => undefined, dispose: () => undefined })) as any,
				setStatusBarMessage: ((text: string) => { statusMessages.push(text); return { dispose: () => undefined }; }) as any,
				showTextDocument: (async (document: unknown, options: unknown) => {
					if (failShow) {
						throw failShow;
					}
					opened.push({ document, options });
				}) as any,
				showWarningMessage: (async (message: string, ...actions: string[]) => {
					warnings.push({ message, actions });
					return warningChoice;
				}) as any,
			},
			workspace: {
				getConfiguration: (() => ({})) as any,
				openTextDocument: (async (uri: unknown) => {
					if (failOpen) {
						throw failOpen;
					}
					return { uri, positionAt: (offset: number) => offset };
				}) as any,
			},
			Range: class { constructor(readonly start: unknown, readonly end: unknown) {} } as any,
			ViewColumn: { Beside: -2 } as any,
		});
		mock.method(loader, "loadFocusIconCatalog", async () => {
			loads++;
			if (failLoad) {
				throw failLoad;
			}
			return { icons, gfxFiles: [{ path: "interface/goals.gfx", source: "vanilla", count: 2 }] };
		});
		mock.method(loader, "loadIconImageUri", async (icon: loader.CatalogIcon) =>
			icon.name === "GFX_goal_a" ? "data:image/png;base64,AAAA" : undefined);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => ({ path }));
		catalog = new FocusIconCatalog(panel(posts));
	});

	afterEach(() => mock.restoreAll());

	it("sends the icons when the page is ready, and loads them once", async () => {
		await catalog.onMessage({ command: "ready" });
		await catalog.onMessage({ command: "ready" });
		assert.strictEqual(loads, 1);
		assert.strictEqual(posts[0].type, "catalog");
		assert.deepStrictEqual(posts[0].data.icons.map((icon: loader.CatalogIcon) => icon.name), ["GFX_goal_a", "GFX_goal_missing"]);
	});

	it("draws every control the page script looks up", () => {
		catalog.initialize();
		const page: string = (catalog.panel.webview as any).html;
		for (const id of ["search", "source", "file", "shine", "count", "status", "grid", "toast"]) {
			assert.ok(page.includes(`id="catalog-${id}"`), id);
		}
		assert.ok(page.includes('id="refresh"'));
		assert.ok(page.includes("window.focusIconCatalogStrings = "));
	});

	it("sends the icons again to a page that was recreated", async () => {
		await catalog.onMessage({ command: "ready" });
		await catalog.onMessage({ command: "ready" });
		assert.deepStrictEqual(posts.map(post => post.type), ["catalog", "catalog"]);
	});

	it("coalesces mixed page reloads and host refreshes and posts only the newest catalog", async () => {
		const finish: ((data: loader.CatalogData) => void)[] = [];
		(loader.loadFocusIconCatalog as any).mock.mockImplementation(
			() => new Promise<loader.CatalogData>(resolve => finish.push(resolve)));
		const ready = catalog.onMessage({ command: "ready" });
		const reloadedPage = catalog.onMessage({ command: "ready" });
		catalog.refresh();
		const firstReload = catalog.onMessage({ command: "reload" });
		catalog.refresh();
		const secondReload = catalog.onMessage({ command: "reload" });
		assert.strictEqual(finish.length, 1);

		finish[0]!({ icons: [], gfxFiles: [] });
		await settle();
		assert.strictEqual(finish.length, 2);
		assert.deepStrictEqual(posts, []);

		const fresh = { icons, gfxFiles: [] };
		finish[1]!(fresh);
		await Promise.all([ready, reloadedPage, firstReload, secondReload]);
		assert.strictEqual(finish.length, 2);
		assert.deepStrictEqual(posts, [{ type: "catalog", data: fresh }]);
	});

	it("refreshes when a setting changes during the first load", async () => {
		const ready = catalog.onMessage({ command: "ready" });
		catalog.refresh();
		await ready;
		assert.strictEqual(loads, 2);
	});

	it("loads nothing for a refresh before the page asked for the icons", async () => {
		catalog.refresh();
		await settle();
		assert.strictEqual(loads, 0);
	});

	it("loads the icons again on reload", async () => {
		await catalog.onMessage({ command: "ready" });
		await catalog.onMessage({ command: "reload" });
		assert.strictEqual(loads, 2);
	});

	it("copies the name of a known icon to the clipboard and tells the page", async () => {
		await catalog.onMessage({ command: "ready" });
		posts.length = 0;
		await catalog.onMessage({ command: "copyName", name: "GFX_goal_a" });
		assert.deepStrictEqual(clipboard, ["GFX_goal_a"]);
		assert.strictEqual(statusMessages.length, 1);
		assert.deepStrictEqual(posts, [{ type: "copyResult", name: "GFX_goal_a", copied: true }]);
	});

	it("tells the page when the clipboard refuses the name", async () => {
		const errors = mock.method(Logger, "error", () => undefined);
		mock.method(console, "error", () => undefined);
		await catalog.onMessage({ command: "ready" });
		posts.length = 0;
		failCopy = new Error("clipboard is locked");
		await catalog.onMessage({ command: "copyName", name: "GFX_goal_a" });
		assert.deepStrictEqual(statusMessages, []);
		assert.strictEqual(errors.mock.callCount(), 1);
		assert.deepStrictEqual(posts, [{ type: "copyResult", name: "GFX_goal_a", copied: false }]);
	});

	it("copies nothing for a name it did not send, or a malformed message", async () => {
		await catalog.onMessage({ command: "ready" });
		posts.length = 0;
		await catalog.onMessage({ command: "copyName", name: "GFX_not_listed" });
		await catalog.onMessage({ command: "copyName", name: 5 });
		await catalog.onMessage("copyName");
		await catalog.onMessage(null);
		assert.deepStrictEqual(clipboard, []);
		assert.deepStrictEqual(posts, [{ type: "copyResult", name: "GFX_not_listed", copied: false }]);
	});

	describe("work still running", () => {
		const finishImage = new Map<string, (uri: string) => void>();
		const finishLoad: ((data: loader.CatalogData) => void)[] = [];
		const reloaded: loader.CatalogData = { icons: [{ ...icons[0]!, texture: "new.dds" }], gfxFiles: [] };
		const requestImage = { command: "requestImages", id: "old", names: ["GFX_goal_a"] };

		// From here on a picture or a load finishes when the test says so.
		function holdImages(): void {
			finishImage.clear();
			(loader.loadIconImageUri as any).mock.mockImplementation((icon: loader.CatalogIcon) =>
				new Promise<string>(resolve => finishImage.set(icon.texture, resolve)));
		}
		function holdLoads(): void {
			finishLoad.length = 0;
			(loader.loadFocusIconCatalog as any).mock.mockImplementation(() =>
				new Promise<loader.CatalogData>(resolve => finishLoad.push(resolve)));
		}

		it("drops a picture from before a reload that finishes after the new one", async () => {
			holdImages();
			await catalog.onMessage({ command: "ready" });
			const old = catalog.onMessage(requestImage);
			(loader.loadFocusIconCatalog as any).mock.mockImplementation(async () => reloaded);
			await catalog.onMessage({ command: "reload" });
			const fresh = catalog.onMessage({ ...requestImage, id: "new" });
			posts.length = 0;

			finishImage.get("new.dds")!("new picture");
			await fresh;
			finishImage.get("a.dds")!("old picture");
			await old;
			assert.deepStrictEqual(posts, [
				{ type: "images", id: "new", images: { GFX_goal_a: "new picture" } },
				{ type: "images", id: "old", images: {} },
			]);
		});

		it("drops a picture asked for while the reload was running", async () => {
			holdImages();
			await catalog.onMessage({ command: "ready" });
			holdLoads();
			const reload = catalog.onMessage({ command: "reload" });
			const old = catalog.onMessage(requestImage);
			posts.length = 0;

			finishLoad[0]!(reloaded);
			await reload;
			finishImage.get("a.dds")!("old picture");
			await old;
			assert.deepStrictEqual(posts.map(post => post.type), ["catalog", "images"]);
			assert.deepStrictEqual(posts[1], { type: "images", id: "old", images: {} });
		});

		it("posts nothing after the panel closed, and leaves a new catalog working", async () => {
			const errors = mock.method(Logger, "error", () => undefined);
			mock.method(console, "error", () => undefined);
			holdImages();
			await catalog.onMessage({ command: "ready" });
			const image = catalog.onMessage(requestImage);
			let finishCopy!: () => void;
			copying = new Promise<void>(resolve => { finishCopy = resolve; });
			const copy = catalog.onMessage({ command: "copyName", name: "GFX_goal_a" });
			holdLoads();
			const load = catalog.onMessage({ command: "reload" });
			posts.length = 0;

			catalog.dispose();
			finishImage.get("a.dds")!("picture");
			finishCopy();
			finishLoad[0]!(reloaded);
			await Promise.all([image, copy, load]);
			assert.deepStrictEqual(posts, []);
			assert.strictEqual(errors.mock.callCount(), 0);

			const next = new FocusIconCatalog(panel(posts));
			const ready = next.onMessage({ command: "ready" });
			finishLoad[1]!(reloaded);
			await ready;
			assert.deepStrictEqual(posts, [{ type: "catalog", data: reloaded }]);
		});

		it("does not report a load that fails after the panel closed", async () => {
			const errors = mock.method(Logger, "error", () => undefined);
			mock.method(console, "error", () => undefined);
			failLoad = new Error("no install path");
			const load = catalog.onMessage({ command: "ready" });
			catalog.dispose();
			await load;
			assert.deepStrictEqual(posts, []);
			assert.strictEqual(errors.mock.callCount(), 0);
		});

		it("answers a burst of refreshes with one more load that starts after the last", async () => {
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			holdLoads();
			catalog.refresh();
			catalog.refresh();
			catalog.refresh();
			assert.strictEqual(finishLoad.length, 1);

			finishLoad[0]!({ icons: [], gfxFiles: [] });
			await settle();
			assert.strictEqual(finishLoad.length, 2);
			assert.deepStrictEqual(posts, []);

			finishLoad[1]!(reloaded);
			await settle();
			assert.strictEqual(finishLoad.length, 2);
			assert.deepStrictEqual(posts, [{ type: "catalog", data: reloaded }]);
		});

		it("loads again instead of reporting a load that fails while a refresh waits", async () => {
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			holdLoads();
			const failing = deferred<loader.CatalogData>();
			(loader.loadFocusIconCatalog as any).mock.mockImplementationOnce(() => failing.promise);
			catalog.refresh();
			catalog.refresh();

			failing.reject(new Error("no install path"));
			await settle();
			assert.strictEqual(finishLoad.length, 1);
			assert.deepStrictEqual(posts, []);

			finishLoad[0]!(reloaded);
			await settle();
			assert.deepStrictEqual(posts, [{ type: "catalog", data: reloaded }]);
		});

		it("uses the same follow-up build for a waiting refresh and a later page reload", async () => {
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			holdLoads();
			catalog.refresh();
			catalog.refresh();
			const reload = catalog.onMessage({ command: "reload" });

			assert.strictEqual(finishLoad.length, 1);
			finishLoad[0]!({ icons: [], gfxFiles: [] });
			await settle();
			assert.strictEqual(finishLoad.length, 2);
			assert.deepStrictEqual(posts, []);
			finishLoad[1]!(reloaded);
			await reload;
			await settle();
			assert.strictEqual(finishLoad.length, 2);
			assert.deepStrictEqual(posts, [{ type: "catalog", data: reloaded }]);
		});

		it("starts no load after the panel closed for a refresh that was waiting", async () => {
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			holdLoads();
			catalog.refresh();
			catalog.refresh();
			catalog.dispose();

			finishLoad[0]!(reloaded);
			await settle();
			assert.strictEqual(finishLoad.length, 1);
			assert.deepStrictEqual(posts, []);
		});
	});

	it("answers an image request with a picture, or null when the texture cannot be read", async () => {
		await catalog.onMessage({ command: "ready" });
		posts.length = 0;
		await catalog.onMessage({ command: "requestImages", id: "1", names: ["GFX_goal_a", "GFX_goal_missing", "GFX_unknown"] });
		assert.deepStrictEqual(posts, [{ type: "images", id: "1", images: { GFX_goal_a: "data:image/png;base64,AAAA", GFX_goal_missing: null } }]);
	});

	it("ignores an image request without an id or a list of names", async () => {
		await catalog.onMessage({ command: "ready" });
		posts.length = 0;
		await catalog.onMessage({ command: "requestImages", id: "1", names: "GFX_goal_a" });
		await catalog.onMessage({ command: "requestImages", names: ["GFX_goal_a"] });
		assert.deepStrictEqual(posts, []);
	});

	it("opens the .gfx file at the sprite's name", async () => {
		await catalog.onMessage({ command: "ready" });
		await catalog.onMessage({ command: "openDefinition", name: "GFX_goal_a" });
		assert.strictEqual(opened.length, 1);
		assert.deepStrictEqual((opened[0].document as any).uri, { path: "interface/goals.gfx" });
		assert.strictEqual(opened[0].options.selection.start, 10);
		assert.strictEqual(opened[0].options.selection.end, 20);
		assert.deepStrictEqual(warnings, []);
	});

	describe("a definition that cannot be opened", () => {
		// The reload is not awaited by the catalog; let the mocked load finish and post.
		const settle = () => new Promise<void>(resolve => setImmediate(resolve));

		it("says so for a name that is no longer in the catalog, and refreshes when asked", async () => {
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			warningChoice = "Refresh";
			await catalog.onMessage({ command: "openDefinition", name: "GFX_goal_gone" });
			await settle();
			assert.deepStrictEqual(warnings, [{ message: "GFX_goal_gone is no longer in the catalog. The catalog may be out of date.", actions: ["Refresh"] }]);
			assert.deepStrictEqual(opened, []);
			assert.strictEqual(loads, 2);
			assert.deepStrictEqual(posts.map(post => post.type), ["catalog"]);
		});

		it("says so for a .gfx file that cannot be found, and refreshes when asked", async () => {
			(fileloader.getFilePathFromModOrHOI4 as any).mock.mockImplementation(async () => undefined);
			await catalog.onMessage({ command: "ready" });
			posts.length = 0;
			warningChoice = "Refresh";
			await catalog.onMessage({ command: "openDefinition", name: "GFX_goal_a" });
			await settle();
			assert.deepStrictEqual(warnings, [{ message: "Cannot find interface/goals.gfx, which defines GFX_goal_a. The catalog may be out of date.", actions: ["Refresh"] }]);
			assert.deepStrictEqual(opened, []);
			assert.strictEqual(loads, 2);
			assert.deepStrictEqual(posts.map(post => post.type), ["catalog"]);
		});

		for (const failure of ["open", "show"] as const) {
			it(`says so when the editor cannot ${failure} the .gfx file, and refreshes when asked`, async () => {
				await catalog.onMessage({ command: "ready" });
				posts.length = 0;
				warningChoice = "Refresh";
				if (failure === "open") {
					failOpen = new Error("definition disappeared");
				} else {
					failShow = new Error("editor could not display the definition");
				}
				await catalog.onMessage({ command: "openDefinition", name: "GFX_goal_a" });
				await settle();
				assert.deepStrictEqual(warnings, [{ message: "Cannot open interface/goals.gfx, which defines GFX_goal_a. The catalog may be out of date.", actions: ["Refresh"] }]);
				assert.deepStrictEqual(opened, []);
				assert.strictEqual(loads, 2);
				assert.deepStrictEqual(posts.map(post => post.type), ["catalog"]);
			});
		}

		it("leaves the catalog as it is when the message is dismissed", async () => {
			await catalog.onMessage({ command: "ready" });
			await catalog.onMessage({ command: "openDefinition", name: "GFX_goal_gone" });
			await settle();
			assert.strictEqual(warnings.length, 1);
			assert.strictEqual(loads, 1);
		});
	});

	it("tells the page when the icons cannot be loaded", async () => {
		failLoad = new Error("no install path");
		await catalog.onMessage({ command: "ready" });
		assert.deepStrictEqual(posts, [{ type: "catalogError", message: "no install path" }]);
	});
});
