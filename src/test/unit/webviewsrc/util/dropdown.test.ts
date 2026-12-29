import * as assert from "assert";
import { JSDOM } from "jsdom";

describe("webviewsrc/util/dropdown menu", () => {
	const globals = globalThis as unknown as { window?: unknown; document?: unknown };
	let previous: typeof globals;
	let page: JSDOM;

	beforeEach(() => {
		previous = { window: globals.window, document: globals.document };
		page = new JSDOM(`<div id="box"><span class="value"></span><div class="option" value="a">a long option</div></div>`);
		Object.assign(page.window, { __i18ntable: {} });
		globals.window = page.window;
		globals.document = page.window.document;
	});

	afterEach(() => {
		globals.window = previous.window;
		globals.document = previous.document;
	});

	it("is at least as wide as its box, and wider when the box is cut short of its options", () => {
		// Required here because the module's localisation reads window as it loads.
		const { DivDropdown } = require("../../../../../webviewsrc/util/dropdown") as typeof import("../../../../../webviewsrc/util/dropdown");
		const box = page.window.document.getElementById("box") as HTMLDivElement;
		box.getBoundingClientRect = () => ({ left: 130, bottom: 30, width: 120 }) as DOMRect;
		const dropdown = new DivDropdown(box);

		box.dispatchEvent(new page.window.MouseEvent("mousedown", { cancelable: true }));
		const list = page.window.document.querySelector("ul")!;

		assert.deepStrictEqual([list.style.width, list.style.minWidth, list.style.maxWidth], ["", "120px", "400px"]);
		dropdown.dispose();
	});
});
