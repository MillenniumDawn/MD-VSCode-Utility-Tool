import * as assert from "assert";
import type * as vscode from "vscode";
import { PreviewManager } from "../../../previewdef/previewmanager";
import { __resetIndexProgressForTests, isIndexingStopped, withIndexProgress } from "../../../util/indexBuild";
import { handOver } from "../host";

describe("previewdef/previewmanager after indexing was cancelled", () => {
	const uri = { path: "/mod/tree.txt", toString: () => "file:///mod/tree.txt" } as vscode.Uri;
	let revealed: number;
	let manager: { _previewProviders: unknown[]; showPreview(uri: vscode.Uri): Promise<unknown> };

	beforeEach(() => {
		revealed = 0;
		handOver({
			ProgressLocation: { Notification: 15 },
			ViewColumn: { Beside: -2 },
			window: {
				withProgress: ((_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: true })) as any,
				createWebviewPanel: (() => ({ webview: {}, reveal: () => { revealed++; } })) as any,
			},
			workspace: { textDocuments: [{ uri }] as any },
		});
		manager = new PreviewManager() as unknown as typeof manager;
		manager._previewProviders = [{
			type: "event",
			canPreview: () => 0,
			previewConstructor: class {
				constructor(_uri: vscode.Uri, readonly panel: vscode.WebviewPanel) {}
				onDispose() {}
				onDependencyChanged() {}
				initializePanelContent() { return Promise.resolve(); }
			},
		}];
	});

	afterEach(() => __resetIndexProgressForTests());

	it("starts it again when a preview is opened, or asked for while it is already open", async () => {
		for (const reveals of [0, 1]) {
			await withIndexProgress("Building...", () => Promise.resolve());
			assert.strictEqual(isIndexingStopped(), true);
			await manager.showPreview(uri);
			assert.strictEqual(isIndexingStopped(), false);
			assert.strictEqual(revealed, reveals);
		}
	});
});
