import { takePostedMessages, recordedPosts, loadEntrypoint, resetWebviewState, installWindowClock, EntrypointListeners } from "./setup";
import * as assert from "assert";
import type * as vscode from "vscode";
import { renderGfxFile } from "../../previewdef/gfx/contentbuilder";
import { renderedHtml } from "../../previewdef/updateablepreview";
import type { PictureAnswer } from "../../previewdef/gfx/protocol";
import { handOverHost, Host } from "../../util/host";

// The GFX preview's page as the host builds it, wired to the webview script.

function gfx(entries: [name: string, texture: string, frames?: number][]): string {
	return `spriteTypes = {
${entries.map(([name, texture, frames]) => `spriteType = { name = "${name}" texturefile = "${texture}" noOfFrames = ${frames ?? 1} }`).join("\n")}
}`;
}

async function render(content: string) {
	const webview = { asWebviewUri: (uri: unknown) => uri, cspSource: "" } as unknown as vscode.Webview;
	const uri = { toString: () => "file:///ws/interface/test.gfx" } as vscode.Uri;
	return renderGfxFile(content, uri, webview);
}

const picture = (texture: string, token = "1"): PictureAnswer => ({
	texture,
	token,
	picture: { uri: `data:image/png;base64,${token}`, width: 200, height: 40, path: `/mod/${texture}` },
});

const observed = new Set<Element>();
let report: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => undefined;
let listeners: EntrypointListeners | undefined;
let clock: ReturnType<typeof installWindowClock>;

// A fresh copy of the script for each page, since it remembers pictures and open requests.
async function open(content: string) {
	const rendered = renderedHtml(await render(content));
	const parsed = new (window as any).DOMParser().parseFromString(rendered, "text/html") as Document;
	document.head.innerHTML = parsed.head.innerHTML;
	document.body.innerHTML = parsed.body.innerHTML;
	delete require.cache[require.resolve("../../../webviewsrc/gfx")];
	listeners = loadEntrypoint(() => require("../../../webviewsrc/gfx")).listeners;
	listeners.attach();
	window.dispatchEvent(new Event("load"));

	const card = (name: string) => document.getElementById(name) as HTMLElement;
	const send = (data: unknown) => window.dispatchEvent(new (window as any).MessageEvent("message", { data }));
	const requests = () => recordedPosts().filter((m) => m.command === "requestPictures");
	return {
		card,
		requests,
		tick: () => clock.advance(30),
		scroll(names: string[], isIntersecting = true) {
			report(names.map((name) => ({ target: card(name), isIntersecting })));
			clock.advance(30);
		},
		filter(text: string) {
			const input = document.getElementById("filter") as HTMLInputElement;
			input.value = text;
			input.dispatchEvent(new Event("input"));
		},
		answer(request: { id: string }, pictures: PictureAnswer[]) {
			send({ type: "pictures", id: request.id, pictures });
		},
		async edit(next: string) {
			const update = (await render(next)).update!;
			send({ type: "updateBody", ...update });
			await new Promise((resolve) => setImmediate(resolve));
		},
		rules: () => [...document.querySelectorAll("head style:not([nonce])")].map((s) => s.textContent as string),
		holder: (name: string) => card(name).querySelector(".gfxPicture") as HTMLElement,
	};
}

describe("webviewsrc/gfx pictures", () => {
	before(() => {
		// The host modules compiled for this project are not the ones the vscode stub handed itself to.
		handOverHost({ workspace: { getConfiguration: () => ({}) } } as unknown as Host);
		(globalThis as any).IntersectionObserver = class {
			constructor(callback: typeof report) { report = callback; }
			observe(card: Element) { observed.add(card); }
			disconnect() { observed.clear(); }
		};
	});

	after(() => {
		handOverHost(undefined);
		delete (globalThis as any).IntersectionObserver;
	});

	beforeEach(() => {
		resetWebviewState();
		takePostedMessages();
		observed.clear();
		(window as any).scroll = () => undefined;
		clock = installWindowClock();
	});

	afterEach(() => {
		listeners?.detach();
		listeners = undefined;
		clock.restore();
		document.head.innerHTML = "";
		document.body.innerHTML = "";
	});

	const two = gfx([["GFX_a", "gfx/a.dds", 2], ["GFX_b", "gfx/b.dds"], ["GFX_a2", "gfx/a.dds"]]);

	it("asks for a picture only when its card scrolls into view, once for every card sharing it", async () => {
		const page = await open(two);
		page.tick();
		assert.deepStrictEqual(page.requests(), []);
		assert.strictEqual(observed.size, 3);

		page.scroll(["GFX_a", "GFX_a2"]);
		assert.deepStrictEqual(page.requests().map((r) => r.textures), [[{ texture: "gfx/a.dds" }]]);

		page.answer(page.requests()[0], [picture("gfx/a.dds")]);
		assert.strictEqual(page.card("GFX_a").title, "GFX_a (100x40x2)\n/mod/gfx/a.dds");
		assert.strictEqual(page.card("GFX_a2").title, "GFX_a2 (200x40x1)\n/mod/gfx/a.dds");
		assert.strictEqual(page.rules().length, 1, "one copy of the data for both cards");
		assert.ok(page.rules()[0]!.includes("width: 200px; height: 40px"));
		assert.strictEqual(page.holder("GFX_a").className, page.holder("GFX_a2").className);
		assert.strictEqual(page.card("GFX_a").querySelector("p")!.style.maxWidth, "200px");
		assert.ok(page.holder("GFX_b").classList.contains("st-gfxPicturePending"));
	});

	it("does not ask for a card scrolled past before the request goes out", async () => {
		const page = await open(two);
		page.scroll(["GFX_b"], true);
		assert.strictEqual(page.requests().length, 1);
		page.answer(page.requests()[0], [picture("gfx/b.dds")]);
		page.scroll(["GFX_a"], false);
		assert.strictEqual(page.requests().length, 1);
	});

	it("asks for what is on screen before what is only near it or was scrolled past", async () => {
		const names = Array.from({ length: 80 }, (_, i) => `GFX_${i}`);
		const page = await open(gfx(names.map((name, i) => [name, `gfx/${i}.dds`])));
		page.scroll(names.slice(0, 48));
		assert.deepStrictEqual(page.requests().map((r) => r.textures.length), [16, 16]);

		// The reader moves on: the first 48 leave, 48 to 79 come near, and only the last one is on screen.
		page.scroll(names.slice(0, 48), false);
		page.card("GFX_79").getBoundingClientRect = () => ({ top: 10, bottom: 100 }) as DOMRect;
		page.scroll(names.slice(48));
		page.answer(page.requests()[0], []);
		const next = page.requests()[2].textures.map((t: { texture: string }) => t.texture);
		assert.deepStrictEqual(next.slice(0, 2), ["gfx/79.dds", "gfx/48.dds"]);
	});

	it("filters before a picture arrives and shows it when it does", async () => {
		const page = await open(two);
		page.scroll(["GFX_a"]);
		page.filter("gfx_b");
		assert.strictEqual(page.card("GFX_a").style.display, "none");
		assert.strictEqual(page.card("GFX_b").style.display, "inline-block");

		page.scroll(["GFX_a"], false);
		page.scroll(["GFX_b"]);
		assert.deepStrictEqual(page.requests()[1].textures, [{ texture: "gfx/b.dds" }]);
		page.answer(page.requests()[0], [picture("gfx/a.dds")]);
		page.answer(page.requests()[1], [picture("gfx/b.dds")]);

		page.filter("");
		assert.strictEqual(page.card("GFX_a").style.display, "inline-block");
		assert.ok(!page.holder("GFX_a").classList.contains("st-gfxPicturePending"));
		assert.strictEqual(page.card("GFX_b").title, "GFX_b (200x40x1)\n/mod/gfx/b.dds");
	});

	it("navigates from a card still waiting for its picture", async () => {
		const page = await open(two);
		page.holder("GFX_b").dispatchEvent(new MouseEvent("click", { bubbles: true }));
		const navigations = recordedPosts().filter((m) => m.command === "navigate");
		assert.strictEqual(navigations.length, 1);
		assert.strictEqual(typeof navigations[0].start, "number");
	});

	it("shows the MISSING box for a texture the host cannot give", async () => {
		const page = await open(two);
		page.scroll(["GFX_b"]);
		page.answer(page.requests()[0], [{ texture: "gfx/b.dds", token: "", picture: null }]);
		assert.strictEqual(page.holder("GFX_b").textContent, "MISSING");
		assert.ok(page.holder("GFX_b").querySelector(".st-missingImageOuter > .st-missingImageInner"));
		assert.strictEqual(page.card("GFX_b").title, "GFX_b\nImage not found");
	});

	it("keeps at most two requests open across a reload, and drops the old list's answers", async () => {
		const names = Array.from({ length: 50 }, (_, i) => `GFX_${i}`);
		const many = gfx(names.map((name, i) => [name, `gfx/${i}.dds`]));
		const page = await open(many);
		page.scroll(names);
		assert.deepStrictEqual(page.requests().map((r) => r.textures.length), [16, 16]);

		await page.edit(many + "\n");
		page.scroll(names);
		assert.strictEqual(page.requests().length, 2, "the old requests are still open");

		page.answer(page.requests()[0], [picture("gfx/0.dds", "stale")]);
		assert.ok(page.holder("GFX_0").classList.contains("st-gfxPicturePending"));
		assert.deepStrictEqual(page.rules(), []);
		assert.strictEqual(page.requests().length, 3);
		assert.strictEqual(page.requests()[2].textures[0].texture, "gfx/0.dds", "asked again for the new list");
	});

	it("keeps an unchanged picture across an edit and replaces a changed one", async () => {
		const page = await open(two);
		page.scroll(["GFX_a", "GFX_b"]);
		page.answer(page.requests()[0], [picture("gfx/a.dds"), picture("gfx/b.dds")]);

		await page.edit(gfx([["GFX_a", "gfx/a.dds"], ["GFX_b", "gfx/b.dds"], ["GFX_new", "gfx/new.dds"]]));
		assert.ok(!page.holder("GFX_a").classList.contains("st-gfxPicturePending"), "shown at once");
		assert.strictEqual(page.rules().length, 2);

		page.scroll(["GFX_a", "GFX_b"]);
		assert.deepStrictEqual(page.requests()[1].textures, [
			{ texture: "gfx/a.dds", have: "1" },
			{ texture: "gfx/b.dds", have: "1" },
		]);
		page.answer(page.requests()[1], [{ texture: "gfx/a.dds", token: "1" }, picture("gfx/b.dds", "2")]);
		assert.ok(page.rules().some((rule) => rule.includes("base64,1)")));
		assert.ok(page.rules().some((rule) => rule.includes("base64,2)")));
		assert.strictEqual(page.rules().length, 2);
	});
});
