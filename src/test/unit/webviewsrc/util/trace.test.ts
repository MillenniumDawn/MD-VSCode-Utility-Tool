import * as assert from "assert";
import { JSDOM } from "jsdom";
import { subscribeTracing } from "../../../../../webviewsrc/util/trace";

describe("webviewsrc/util/trace status", () => {
	const globals = globalThis as unknown as { window?: unknown; document?: unknown };
	let previous: typeof globals;
	let page: JSDOM;

	beforeEach(() => {
		previous = { window: globals.window, document: globals.document };
		page = new JSDOM(`
			<div id="content"><div id="placeholder"><div data-gridbox-item="a_very_long_focus_id">focus</div></div></div>
			<div id="trace-status-container"><span id="trace-status"></span><button id="clear-trace"></button></div>`);
		globals.window = page.window;
		globals.document = page.window.document;
	});

	afterEach(() => {
		globals.window = previous.window;
		globals.document = previous.document;
	});

	it("carries the full text as a tooltip, and drops it with the trace", () => {
		subscribeTracing({ contentId: "content", placeholderId: "placeholder", statusText: id => `Tracing: ${id}` });
		const { document, MouseEvent } = page.window;
		const status = document.getElementById("trace-status")!;

		document.querySelector("[data-gridbox-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
		assert.strictEqual(status.title, "Tracing: a_very_long_focus_id");

		document.getElementById("clear-trace")!.click();
		assert.strictEqual(status.title, "");
	});
});
