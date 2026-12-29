import * as assert from "node:assert/strict";
import { JSDOM } from "jsdom";

describe("world map transfer in the webview", () => {
	it("keeps replacement data separate from stale summaries and slices", () => {
		const { window } = new JSDOM();
		Object.assign(window, { __i18ntable: {} });
		const posts: unknown[] = [];
		const globals = globalThis as any;
		const previousWindow = globals.window;
		globals.window = window;
		// Another unit suite may have initialized the webview API already. Stub the API method
		// as well as supplying a bridge for a standalone run of this file.
		const acquire = globals.acquireVsCodeApi;
		globals.acquireVsCodeApi = () => ({ postMessage() {}, getState() { return {}; }, setState() {} });
		const { vscode } = require("../../../../../webviewsrc/util/vscode") as typeof import("../../../../../webviewsrc/util/vscode");
		const previousPost = vscode.postMessage;
		vscode.postMessage = message => posts.push(message);
		const { Loader } = require("../../../../../webviewsrc/worldmap/loader") as typeof import("../../../../../webviewsrc/worldmap/loader");
		const loader = new Loader();
		try {
			const send = (data: unknown) => window.dispatchEvent(new window.MessageEvent("message", { data }));
			const summary = {
				command: "provincemapsummary",
				data: { provinces: [], states: [], countries: [], strategicRegions: [], statesCount: 2 },
			};
			const slice = { command: "states", start: 0, end: 2, data: JSON.stringify([null, { id: 1, owner: "UKR" }]) };
			const staleData = JSON.stringify([null, { id: 1, owner: "PER" }]);
			send({ ...summary, transferId: 1 });
			send({ ...summary, transferId: 2 });
			send({ ...summary, transferId: 1 });
			send({ ...slice, transferId: 1, data: staleData });
			assert.deepStrictEqual(posts, [
				{ command: "loaded", force: false },
				{ command: "requeststates", start: 0, end: 2, transferId: 1 },
				{ command: "requeststates", start: 0, end: 2, transferId: 2 },
			]);
			send({ ...slice, transferId: 2 });
			send({ ...slice, transferId: 1, data: staleData });
			assert.deepStrictEqual(posts.at(-1), { command: "maploaded", transferId: 2 });
			assert.strictEqual(posts.length, 4);
			assert.strictEqual(loader.worldMap.getStateById(1)?.owner, "UKR");

			send({ ...summary, transferId: 3 });
			loader.refresh();
			send({ ...slice, transferId: 3 });
			assert.deepStrictEqual(posts.at(-1), { command: "loaded", force: true });
		} finally {
			loader.dispose();
			vscode.postMessage = previousPost;
			window.close();
			if (previousWindow === undefined) {
				delete globals.window;
			} else {
				globals.window = previousWindow;
			}
			if (acquire === undefined) {
				delete globals.acquireVsCodeApi;
			} else {
				globals.acquireVsCodeApi = acquire;
			}
		}
	});
});
