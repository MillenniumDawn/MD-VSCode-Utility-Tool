import { takePostedMessages, recordedPosts, loadEntrypoint, useEntrypoint, resetWebviewState, installWindowClock, EntrypointListeners } from "./setup";
import * as assert from "assert";

// The ids the host's page shell gives the catalog's controls (renderCatalogHtml).
const body = `
<input id="catalog-search" type="search"/>
<select id="catalog-source"><option value="all">All</option><option value="mod">Mod</option><option value="parent">Parent</option><option value="vanilla">Vanilla</option></select>
<select id="catalog-file"><option value="">All files</option></select>
<input id="catalog-shine" type="checkbox" checked/>
<span id="catalog-count"></span>
<button id="refresh"></button>
<div id="catalog-status"></div>
<div id="catalog-grid"></div>
<div id="catalog-toast"></div>`;

const observed: Element[] = [];
class FakeIntersectionObserver {
	constructor(private readonly callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
	observe(target: Element) { observed.push(target); }
	unobserve() {}
	disconnect() { observed.length = 0; }
	// Brings every observed tile into view.
	show() { this.callback(observed.map(target => ({ isIntersecting: true, target }))); }
}
let lastObserver: FakeIntersectionObserver | undefined;
// What the page posted while it loaded, before the first test empties the log.
let loadPosts: any[] = [];

const catalog = {
	icons: [
		{ name: "GFX_focus_generic_industry_1", gfxFile: "interface/goals.gfx", texture: "gfx/interface/goals/industry.dds", source: "vanilla", shine: false },
		{ name: "GFX_focus_generic_industry_1_shine", gfxFile: "interface/goals_shine.gfx", texture: "gfx/interface/goals/industry.dds", source: "vanilla", shine: true },
		{ name: "GFX_MD_focus_ROM_army", gfxFile: "interface/MD_goals.gfx", texture: "gfx/interface/goals/ROM/infantry.dds", source: "mod", shine: false },
	],
	gfxFiles: [
		{ path: "interface/MD_goals.gfx", source: "mod", count: 1 },
		{ path: "interface/goals.gfx", source: "vanilla", count: 1 },
	],
};

const { listeners } = loadEntrypoint(() => require("../../../webviewsrc/focusiconcatalog"));

function tile(name: string): HTMLElement {
	return document.querySelector(`.catalog-tile[data-name="${name}"]`) as HTMLElement;
}

function copyResult(name: string, copied: boolean): void {
	window.dispatchEvent(new MessageEvent("message", { data: { type: "copyResult", name, copied } }));
}

describe("webviewsrc/focusiconcatalog", () => {
	useEntrypoint(listeners);

	before(() => {
		(globalThis as any).IntersectionObserver = class extends FakeIntersectionObserver {
			constructor(callback: any) {
				super(callback);
				lastObserver = this;
			}
		};
		resetWebviewState();
		document.body.innerHTML = body;
		window.dispatchEvent(new Event("load"));
		loadPosts = takePostedMessages();
		window.dispatchEvent(new MessageEvent("message", { data: { type: "catalog", data: catalog } }));
	});

	after(() => {
		delete (globalThis as any).IntersectionObserver;
	});

	it("asks for the icons once the page has loaded", () => {
		assert.deepStrictEqual(loadPosts, [{ command: "ready" }]);
	});

	it("draws a tile per icon and hides shine sprites by default", () => {
		assert.strictEqual(document.querySelectorAll(".catalog-tile").length, 3);
		assert.strictEqual(tile("GFX_focus_generic_industry_1_shine").hidden, true);
		assert.strictEqual(tile("GFX_MD_focus_ROM_army").hidden, false);
		assert.strictEqual(document.getElementById("catalog-count")!.textContent, "2 of 3 icons");
	});

	it("finds a tile by its texture path and copies the sprite name", () => {
		const search = document.getElementById("catalog-search") as HTMLInputElement;
		search.value = "GFX\\INTERFACE\\GOALS\\ROM\\INFANTRY.DDS";
		search.dispatchEvent(new Event("input"));
		assert.strictEqual(document.getElementById("catalog-count")!.textContent, "1 of 3 icons");
		assert.strictEqual(tile("GFX_MD_focus_ROM_army").hidden, false);
		takePostedMessages();
		tile("GFX_MD_focus_ROM_army").dispatchEvent(new MouseEvent("click", { bubbles: true }));
		assert.deepStrictEqual(takePostedMessages(), [{ command: "copyName", name: "GFX_MD_focus_ROM_army" }]);
		search.value = "";
		search.dispatchEvent(new Event("input"));
	});

	it("shows a copy as done only once the host says so", () => {
		const copied = tile("GFX_MD_focus_ROM_army");
		const toast = document.getElementById("catalog-toast")!;
		copied.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		assert.ok(!copied.classList.contains("copied"));
		assert.ok(!toast.classList.contains("visible"));

		copyResult("GFX_MD_focus_ROM_army", true);
		assert.ok(copied.classList.contains("copied"));
		assert.ok(toast.classList.contains("visible"));
		assert.strictEqual(toast.textContent, "Copied GFX_MD_focus_ROM_army");
	});

	it("says when a name was not copied, until a copy works", () => {
		const failed = tile("GFX_focus_generic_industry_1");
		const status = document.getElementById("catalog-status")!;
		copyResult("GFX_focus_generic_industry_1", false);
		assert.ok(!failed.classList.contains("copied"));
		assert.strictEqual(status.textContent, "Cannot copy GFX_focus_generic_industry_1");

		copyResult("GFX_focus_generic_industry_1", true);
		assert.ok(failed.classList.contains("copied"));
		assert.strictEqual(status.textContent, "");
	});

	it("leaves another status message alone when a copy works", () => {
		const status = document.getElementById("catalog-status")!;
		status.textContent = "Loading focus icons...";
		copyResult("GFX_MD_focus_ROM_army", true);
		assert.strictEqual(status.textContent, "Loading focus icons...");
		status.textContent = "";
	});

	it("copies with Enter and Space", () => {
		for (const key of ["Enter", " "]) {
			takePostedMessages();
			tile("GFX_MD_focus_ROM_army").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
			assert.deepStrictEqual(takePostedMessages(), [{ command: "copyName", name: "GFX_MD_focus_ROM_army" }], key);
		}
	});

	it("opens the definition on ctrl+click instead of copying", () => {
		takePostedMessages();
		tile("GFX_focus_generic_industry_1").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
		assert.deepStrictEqual(takePostedMessages(), [{ command: "openDefinition", name: "GFX_focus_generic_industry_1" }]);
	});

	it("filters by search text, source and file", () => {
		const search = document.getElementById("catalog-search") as HTMLInputElement;
		search.value = "rom_army";
		search.dispatchEvent(new Event("input"));
		assert.strictEqual(tile("GFX_focus_generic_industry_1").hidden, true);
		assert.strictEqual(tile("GFX_MD_focus_ROM_army").hidden, false);
		search.value = "";
		search.dispatchEvent(new Event("input"));

		const source = document.getElementById("catalog-source") as HTMLSelectElement;
		source.value = "vanilla";
		source.dispatchEvent(new Event("change"));
		assert.strictEqual(tile("GFX_MD_focus_ROM_army").hidden, true);
		assert.strictEqual(tile("GFX_focus_generic_industry_1").hidden, false);
		source.value = "all";
		source.dispatchEvent(new Event("change"));

		const file = document.getElementById("catalog-file") as HTMLSelectElement;
		assert.deepStrictEqual([...file.options].map(o => o.value), ["", "interface/MD_goals.gfx", "interface/goals.gfx"]);
		file.value = "interface/MD_goals.gfx";
		file.dispatchEvent(new Event("change"));
		assert.strictEqual(tile("GFX_focus_generic_industry_1").hidden, true);
		file.value = "";
		file.dispatchEvent(new Event("change"));
	});

	it("asks for the pictures of tiles in view and draws what comes back", async () => {
		takePostedMessages();
		lastObserver!.show();
		await new Promise(resolve => setTimeout(resolve, 60));
		const requests = takePostedMessages().filter(m => m.command === "requestImages");
		assert.strictEqual(requests.length, 1);
		assert.deepStrictEqual(requests[0].names, ["GFX_focus_generic_industry_1", "GFX_MD_focus_ROM_army"], "not the hidden shine sprite");

		window.dispatchEvent(new MessageEvent("message", { data: { type: "images", id: requests[0].id, images: {
			GFX_MD_focus_ROM_army: "data:image/png;base64,AAAA",
			GFX_focus_generic_industry_1: null,
		} } }));
		assert.strictEqual(tile("GFX_MD_focus_ROM_army").querySelector("img")!.getAttribute("src"), "data:image/png;base64,AAAA");
		assert.ok(tile("GFX_focus_generic_industry_1").querySelector(".catalog-image")!.classList.contains("missing"));
	});

	it("asks the host to reload on refresh", () => {
		takePostedMessages();
		document.getElementById("refresh")!.dispatchEvent(new MouseEvent("click"));
		assert.deepStrictEqual(takePostedMessages(), [{ command: "reload" }]);
	});
});

describe("webviewsrc/focusiconcatalog picture requests", () => {
	const names = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `GFX_${from + i}`);
	let report: (entries: { target: Element; isIntersecting: boolean }[]) => void;
	let page: EntrypointListeners | undefined;
	let clock: ReturnType<typeof installWindowClock>;

	const send = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data }));
	const requests = () => recordedPosts().filter(m => m.command === "requestImages");
	const answer = (request: { id: string; names: string[] }) =>
		send({ type: "images", id: request.id, images: Object.fromEntries(request.names.map(name => [name, "data:image/png;base64,AAAA"])) });

	function sendIcons(count: number, shine: string[] = []): void {
		send({ type: "catalog", data: { gfxFiles: [], icons: names(0, count).map(name => (
			{ name, gfxFile: "interface/goals.gfx", texture: `${name}.dds`, source: "mod", shine: shine.includes(name) })) } });
		clock.advance(30);
	}

	// A fresh copy of the script for each test, since it remembers its open requests.
	function open(count: number, shine?: string[]): void {
		resetWebviewState();
		document.body.innerHTML = body;
		delete require.cache[require.resolve("../../../webviewsrc/focusiconcatalog")];
		page = loadEntrypoint(() => require("../../../webviewsrc/focusiconcatalog")).listeners;
		page.attach();
		window.dispatchEvent(new Event("load"));
		sendIcons(count, shine);
	}

	function scroll(shown: string[], isIntersecting = true): void {
		report(shown.map(name => ({ target: tile(name), isIntersecting })));
		clock.advance(30);
	}

	function search(text: string): void {
		const input = document.getElementById("catalog-search") as HTMLInputElement;
		input.value = text;
		input.dispatchEvent(new Event("input"));
		clock.advance(30);
	}

	function observe(): void {
		(globalThis as any).IntersectionObserver = class {
			constructor(callback: typeof report) { report = callback; }
			observe() {}
			disconnect() {}
		};
	}

	beforeEach(() => {
		observe();
		clock = installWindowClock();
	});

	afterEach(() => {
		page?.detach();
		page = undefined;
		clock.restore();
		delete (globalThis as any).IntersectionObserver;
		document.body.innerHTML = "";
	});

	it("has two requests open at most, and asks for tiles on screen before those near it", () => {
		open(80);
		scroll(names(0, 48));
		assert.deepStrictEqual(requests().map(r => r.names), [names(0, 16), names(16, 32)]);

		scroll(names(0, 48), false);
		tile("GFX_79").getBoundingClientRect = () => ({ top: 10, bottom: 100 }) as DOMRect;
		scroll(names(48, 80));
		assert.strictEqual(requests().length, 2);
		answer(requests()[0]);
		assert.deepStrictEqual(requests()[2].names, ["GFX_79", ...names(48, 63)]);
	});

	it("drops a tile that left before its turn, and asks for it when it comes back", () => {
		open(40);
		scroll(names(0, 32));
		scroll(["GFX_35"]);
		scroll(["GFX_35"], false);
		answer(requests()[0]);
		assert.strictEqual(requests().length, 2);

		scroll(["GFX_35"]);
		assert.deepStrictEqual(requests()[2].names, ["GFX_35"]);
	});

	it("counts requests from before a reload until they are answered, and draws nothing from them", () => {
		open(40);
		scroll(names(0, 40));
		sendIcons(40);
		scroll(names(0, 40));
		assert.strictEqual(requests().length, 2, "the old requests are still open");

		answer(requests()[0]);
		assert.strictEqual(document.querySelector(".catalog-tile img"), null);
		assert.strictEqual(requests().length, 3);
		assert.deepStrictEqual(requests()[2].names, names(0, 16), "asked again for the new icons");

		// The host answers a request about replaced icons with none, which frees its place too.
		send({ type: "images", id: requests()[1].id, images: {} });
		assert.deepStrictEqual(requests()[3].names, names(16, 32));
		answer(requests()[2]);
		assert.ok(tile("GFX_0").querySelector("img"));
		assert.deepStrictEqual(requests()[4].names, names(32, 40));
	});

	it("ignores an answer to a request it did not make", () => {
		open(1);
		send({ type: "images", id: "an earlier page:0", images: { GFX_0: "data:image/png;base64,AAAA" } });
		assert.strictEqual(tile("GFX_0").querySelector("img"), null);
	});

	it("asks for no tile the filter hides", () => {
		open(3);
		search("gfx_1");
		scroll(names(0, 3));
		assert.deepStrictEqual(requests().map(r => r.names), [["GFX_1"]]);

		search("");
		scroll(names(0, 3));
		assert.deepStrictEqual(requests()[1].names, ["GFX_0", "GFX_2"]);
	});

	it("asks for every tile without an observer, two requests at a time, and for one the filter shows", () => {
		delete (globalThis as any).IntersectionObserver;
		open(40, ["GFX_39"]);
		assert.deepStrictEqual(requests().map(r => r.names), [names(0, 16), names(16, 32)]);
		answer(requests()[0]);
		assert.deepStrictEqual(requests()[2].names, names(32, 39));
		answer(requests()[1]);
		answer(requests()[2]);

		const shine = document.getElementById("catalog-shine") as HTMLInputElement;
		shine.checked = false;
		shine.dispatchEvent(new Event("change"));
		clock.advance(30);
		assert.deepStrictEqual(requests()[3].names, ["GFX_39"]);
	});
});
