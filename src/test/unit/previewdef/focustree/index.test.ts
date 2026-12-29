import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { JSDOM } from "jsdom";
import { focusTreePreviewDef } from "../../../../previewdef/focustree";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import * as fingerprint from "../../../../previewdef/focustree/fingerprint";
import { standardFocusTreeLayout } from "../../../../previewdef/focustree/layout";
import { type FocusTree, focusTreesToDisplay } from "../../../../previewdef/focustree/schema";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as imagecache from "../../../../util/image/imagecache";
import { handOver } from "../../host";

const file = "common/national_focus/test.txt";

const fakeUri: vscode.Uri = {
	scheme: "file",
	path: "/mod/common/national_focus/test.txt",
	fsPath: "/mod/common/national_focus/test.txt",
	toString: () => "file:///mod/common/national_focus/test.txt",
	with: (fragment: { fragment?: string }) => ({ ...fakeUri, fragment: fragment.fragment ?? "" }),
} as unknown as vscode.Uri;

const focus = (id: string, x = 0) => ({
	id, x, y: 0, icon: [{ icon: `GFX_${id}` }], text: undefined, textIcon: undefined, overlay: undefined,
	token: { start: 0, end: 10 }, file,
});

const tree = (id: string, isSharedFocues: boolean, x = 0) => ({
	id, isSharedFocues, focuses: { [`${id}_focus`]: focus(`${id}_focus`, x) },
	inlayWindows: [], inlayWindowRefs: [], warnings: [], allowBranchOptions: [],
}) as unknown as FocusTree;

function makePreview() {
	const disposable = { dispose: () => undefined };
	handOver({
		EventEmitter: class {
			event = () => disposable;
			fire() {}
			dispose() {}
		} as any,
		Disposable: {
			from: (...disposables: { dispose: () => void }[]) => ({
				dispose: () => disposables.forEach(d => d.dispose()),
			}),
		} as any,
		workspace: {
			textDocuments: [],
			getWorkspaceFolder: () => undefined,
			getConfiguration: () => ({}),
			onDidChangeConfiguration: () => disposable,
		},
		window: {
			createOutputChannel: () => ({ appendLine: () => undefined, show: () => undefined, dispose: () => undefined }),
		},
	} as any);
	refreshFeatureFlags();
	const panel = {
		webview: {
			html: "",
			cspSource: "",
			asWebviewUri: (uri: unknown) => uri,
			postMessage: async () => true,
			onDidReceiveMessage: () => disposable,
		},
		visible: true,
		onDidChangeViewState: () => disposable,
		onDidDispose: () => disposable,
	};
	const preview = new (focusTreePreviewDef as any).previewConstructor(fakeUri, panel) as any;
	return { preview, panel };
}

describe("previewdef/focustree preview fingerprints", () => {
	afterEach(() => {
		mock.restoreAll();
	});

	it("fingerprints trees that came through focusTreesToDisplay twice only once", () => {
		const { preview } = makePreview();
		const parsed = [tree("own", false), tree("shared", true)];
		const first = focusTreesToDisplay(parsed);
		const second = focusTreesToDisplay(parsed);
		assert.notStrictEqual(first, second);

		const fingerprints = preview.treeFingerprintsFor(first, standardFocusTreeLayout);

		assert.strictEqual(preview.treeFingerprintsFor(second, standardFocusTreeLayout), fingerprints);
	});

	it("fingerprints again once a reparse hands back different trees", () => {
		const { preview } = makePreview();
		const fingerprints = preview.treeFingerprintsFor(focusTreesToDisplay([tree("own", false)]), standardFocusTreeLayout);

		const edited = preview.treeFingerprintsFor(focusTreesToDisplay([tree("own", false, 3)]), standardFocusTreeLayout);

		assert.notStrictEqual(edited, fingerprints);
		assert.notStrictEqual(edited.structural, fingerprints.structural);
	});

	it("fingerprints once for a structural edit, across the early-out check and the render result", async () => {
		const { preview, panel } = makePreview();
		mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({}));
		mock.method(imagecache, "getSpriteByGfxName", async () => ({ width: 8, height: 8, frame: () => undefined }));
		const structural = mock.method(fingerprint, "computeTreeStructuralFingerprint", fingerprint.computeTreeStructuralFingerprint);
		const icon = mock.method(fingerprint, "computeTreeIconFingerprint", fingerprint.computeTreeIconFingerprint);
		const result = { focusTrees: [tree("own", false), tree("shared", true)], gfxFiles: [], overlayGfxFiles: [] };
		preview.focusTreeLoader = { file, setProgressListener: () => undefined, load: async () => ({ result, dependencies: [] }) };
		// What the last render left behind, so this partial render is an edit that has to be drawn.
		preview.lastTreeStructural = "before the edit";
		preview.lastTreeIcon = "before the edit";

		const rendered = await preview.renderContent({ getText: () => "" }, fakeUri, panel.webview, { partial: true, dependencyChanged: false });

		assert.ok(rendered);
		assert.strictEqual(structural.mock.callCount(), 1);
		assert.strictEqual(icon.mock.callCount(), 1);
	});

	it("shows the parser diagnostic on first open and keeps the last tree with a warning during edits", async () => {
		const { preview, panel } = makePreview();
		const updates: unknown[] = [];
		mock.method(panel.webview, "postMessage", async (message: unknown) => {
			updates.push(message);
			return true;
		});
		mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({}));
		mock.method(imagecache, "getSpriteByGfxName", async () => ({ width: 8, height: 8, frame: () => undefined }));
		const source = "focus_tree = { id = own focus = { id = own_focus x = 0 y = 0 } }";
		const commentsOnly = "# No focus trees";
		let text = source + "\n}";
		let loaderFails = false;
		const options = { partial: false, dependencyChanged: false };
		const render = () => preview.renderContent({ getText: () => text }, fakeUri, panel.webview, options);
		preview.focusTreeLoader = {
			file,
			setProgressListener: () => undefined,
			load: async () => {
				if (loaderFails) {
					throw new Error("Focus data unavailable");
				}
				parseHoi4File(text, "In file " + file + ":\n");
				return { result: { focusTrees: text === commentsOnly ? [] : [tree("own", false)], gfxFiles: [], overlayGfxFiles: [] } };
			},
		};

		const errorPage = JSDOM.fragment(await render());
		const diagnostic = errorPage.querySelector("pre")?.textContent?.replace(/\u00a0/g, " ") ?? "";
		assert.match(diagnostic, /In file common\/national_focus\/test\.txt:.*File content can't be completely parsed at \(2, 2\)/s);
		text = source;
		const lastGood = await render();
		assert.ok(lastGood.update);
		await preview.onRenderApplied(lastGood, false, false);
		options.partial = true;
		text += "\n}";
		assert.strictEqual(await render(), null);
		assert.match((updates.at(-1) as { message: string }).message, /Showing the last available focus tree.*\(2, 2\)/s);
		text = source;
		assert.strictEqual(await render(), null);
		assert.deepStrictEqual(updates.at(-1), { type: "renderError", message: "" });

		text += "\n}";
		assert.strictEqual(await render(), null);
		const warning = updates.at(-1);
		assert.match((warning as { message: string }).message, /Showing the last available focus tree.*\(2, 2\)/s);

		text = commentsOnly;
		loaderFails = true;
		assert.strictEqual(await render(), null);
		assert.strictEqual(updates.at(-1), warning, "a load failure cannot confirm that the syntax recovered");

		loaderFails = false;
		options.dependencyChanged = true;
		assert.strictEqual(await render(), null, "the last rendered tree stays visible");
		assert.deepStrictEqual(updates.at(-1), { type: "renderError", message: "" });
	});
});
