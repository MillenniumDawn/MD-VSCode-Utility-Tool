import * as assert from "assert";
import { closePage, openPage } from "./page";

const page = '<input id="filter"><div id="GFX_Navy" class="spriteTypePreview"></div><div id="GFX_Army" class="spriteTypePreview"></div>';

describe("webviewsrc/gfx filter text as typed", () => {
	beforeEach(() => {
		// jsdom has none, and nothing here waits for a picture.
		Object.assign(globalThis, { IntersectionObserver: class { observe() {} disconnect() {} } });
	});

	afterEach(() => {
		closePage();
		delete (globalThis as any).IntersectionObserver;
	});

	async function open(saved: Record<string, unknown> = {}) {
		const { document: opened, state } = await openPage(page, saved, () => require("../../../../webviewsrc/gfx") as typeof import("../../../../webviewsrc/gfx"));
		const box = opened.querySelector<HTMLInputElement>("#filter")!;
		const shown = () => [...opened.querySelectorAll<HTMLElement>(".spriteTypePreview")].filter((card) => card.style.display !== "none").map((card) => card.id);
		return { box, shown, state };
	}

	it("keeps the case for the reader and ignores it for the filter", async () => {
		const { box, shown, state } = await open();

		box.value = "gfx_NAVY";
		box.dispatchEvent(new window.Event("input"));

		assert.deepStrictEqual(shown(), ["GFX_Navy"]);
		assert.strictEqual(state().filter, "gfx_NAVY");
	});

	it("shows a restored filter the way it was typed", async () => {
		const { box, shown } = await open({ filter: "GFX_navy" });

		assert.strictEqual(box.value, "GFX_navy");
		assert.deepStrictEqual(shown(), ["GFX_Navy"]);
	});
});
