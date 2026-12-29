// A preview page of its own for one test: a fresh DOM, fresh copies of the webview modules, and
// whatever an earlier draw of the same panel left in the webview state.
import * as assert from "assert";
import { JSDOM, VirtualConsole } from "jsdom";
import * as path from "path";

// out-test/webviewsrc, from out-test/src/test/unit/webviewsrc.
const compiledWebview = path.resolve(__dirname, "../../../../webviewsrc") + path.sep;

// The modules read their globals and take the editor API once, as they load.
function forgetWebviewModules(): void {
	for (const file of Object.keys(require.cache)) {
		if (file.startsWith(compiledWebview)) {
			delete require.cache[file];
		}
	}
}

// Requires the entry point into the page and fires `load`, as the webview does.
export async function openPage(body: string, saved: Record<string, unknown>, entry: () => unknown) {
	const errors: unknown[] = [];
	const virtualConsole = new VirtualConsole();
	virtualConsole.on("jsdomError", (error) => errors.push(error));
	const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { virtualConsole });
	// Past jsdom's own load event, so the entry point only hears the one fired below.
	await new Promise((resolve) => dom.window.addEventListener("load", resolve));

	let state = saved;
	dom.window.scroll = () => {};
	Object.assign(dom.window, { __i18ntable: {} });
	Object.assign(globalThis, {
		window: dom.window,
		document: dom.window.document,
		acquireVsCodeApi: () => ({
			postMessage: () => {},
			getState: () => state,
			setState: (next: Record<string, unknown>) => {
				state = next;
			},
		}),
	});

	forgetWebviewModules();
	const tryRunError = require("../../../../webviewsrc/util/tryRunError") as typeof import("../../../../webviewsrc/util/tryRunError");
	tryRunError.setTryRunErrorReporter((error) => errors.push(error));
	entry();
	dom.window.dispatchEvent(new dom.window.Event("load"));
	assert.deepStrictEqual(errors, []);

	return { document: dom.window.document, state: () => state };
}

export function closePage(): void {
	forgetWebviewModules();
	(globalThis as any).window?.close();
	for (const name of ["window", "document", "acquireVsCodeApi"]) {
		delete (globalThis as any)[name];
	}
}
