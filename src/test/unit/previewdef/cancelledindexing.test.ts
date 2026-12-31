import * as assert from "assert";
import type * as vscode from "vscode";
import { PreviewBase } from "../../../previewdef/previewbase";
import { PreviewManager } from "../../../previewdef/previewmanager";
import { __resetIndexProgressForTests, isIndexingStopped, withIndexProgress } from "../../../util/indexBuild";
import { settle } from "../async";
import { handOver } from "../host";

// What the open previews do once the reader has pressed Cancel on the indexing notification, and what
// starts the indexing again. The Cancel itself is in util/indexBuild.test.ts.

class TestPreview extends PreviewBase {
	public drawn: string[] = [];

	protected getContent(_document: vscode.TextDocument, dependencyChanged = false): Promise<string> {
		this.drawn.push(dependencyChanged ? "page from reloaded files" : "page");
		return Promise.resolve("<page>");
	}

	protected override sendPartialUpdate(_document: vscode.TextDocument, dependencyChanged = false): Promise<void> {
		this.drawn.push(dependencyChanged ? "update from reloaded files" : "update");
		return Promise.resolve();
	}
}

describe("an open preview after indexing was cancelled", () => {
	let textDocuments: vscode.TextDocument[];
	let previews: TestPreview[];

	beforeEach(() => {
		const disposable = { dispose() {} };
		textDocuments = [];
		previews = [];
		handOver({
			EventEmitter: class {
				event = () => disposable;
				fire() {}
				dispose() {}
			} as any,
			Disposable: {
				from: (...items: { dispose(): void }[]) => ({ dispose: () => items.forEach((item) => item.dispose()) }),
			} as any,
			ProgressLocation: { Notification: 15 },
			window: {
				withProgress: ((_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: true })) as any,
			},
			workspace: { textDocuments: textDocuments as any },
		});
	});

	afterEach(() => {
		previews.forEach((preview) => preview.dispose());
		__resetIndexProgressForTests();
	});

	const cancelIndexing = () => withIndexProgress("Building...", () => Promise.resolve());

	/** A preview whose first page is up. */
	async function open(name: string) {
		const uri = { toString: () => `file:///mod/${name}` } as vscode.Uri;
		const document = { uri } as vscode.TextDocument;
		textDocuments.push(document);
		let send!: (message: unknown) => void;
		const preview = new TestPreview(uri, {
			webview: {
				html: "",
				onDidReceiveMessage: (listener: typeof send) => {
					send = listener;
					return { dispose() {} };
				},
			},
			onDidDispose: () => ({ dispose() {} }),
		} as unknown as vscode.WebviewPanel);
		previews.push(preview);
		await preview.initializePanelContent(document);
		preview.drawn.length = 0;
		return { preview, document, refresh: () => send({ command: "reload" }) };
	}

	it("starts it again on Refresh, and draws every open preview from what the indexes then know", async () => {
		const refreshed = await open("tree.txt");
		const other = await open("events.txt");
		await cancelIndexing();
		refreshed.refresh();
		await settle();
		assert.strictEqual(isIndexingStopped(), false);
		assert.deepStrictEqual(refreshed.preview.drawn, ["page from reloaded files"]);
		assert.deepStrictEqual(other.preview.drawn, ["update from reloaded files"]);
	});

	it("does not start it again for an edit", async () => {
		const { preview, document } = await open("tree.txt");
		await cancelIndexing();
		await preview.onDocumentChange(document);
		assert.strictEqual(isIndexingStopped(), true);
		assert.deepStrictEqual(preview.drawn, ["update"]);
	});

	it("leaves a closed preview alone", async () => {
		const refreshed = await open("tree.txt");
		const closed = await open("events.txt");
		await cancelIndexing();
		closed.preview.dispose();
		refreshed.refresh();
		await settle();
		assert.deepStrictEqual(closed.preview.drawn, []);
	});

	it("leaves the other previews alone on a Refresh when nothing was cancelled", async () => {
		const refreshed = await open("tree.txt");
		const other = await open("events.txt");
		refreshed.refresh();
		await settle();
		assert.deepStrictEqual(refreshed.preview.drawn, ["page"]);
		assert.deepStrictEqual(other.preview.drawn, []);
	});
});

describe("asking for a preview after indexing was cancelled", () => {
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
