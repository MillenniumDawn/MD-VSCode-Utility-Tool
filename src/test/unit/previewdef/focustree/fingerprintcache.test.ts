import * as assert from "assert";
import { focusTreePreviewDef } from "../../../../previewdef/focustree";
import { focusTreesToDisplay, type FocusTree } from "../../../../previewdef/focustree/schema";
import { standardFocusTreeLayout } from "../../../../previewdef/focustree/layout";
import { handOver } from "../../host";

describe("previewdef/focustree fingerprint cache", () => {
	it("reuses the fingerprint when the same parsed trees came through focusTreesToDisplay", () => {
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
		const panel = {
			webview: {
				html: "",
				cspSource: "",
				asWebviewUri: (u: unknown) => u,
				postMessage: async () => true,
				onDidReceiveMessage: () => disposable,
			},
			visible: true,
			onDidChangeViewState: () => disposable,
			onDidDispose: () => disposable,
		};
		const uri = {
			scheme: "file",
			path: "/mod/common/national_focus/usa.txt",
			fsPath: "/mod/common/national_focus/usa.txt",
			toString: () => "file:///mod/common/national_focus/usa.txt",
		};
		const preview = new (focusTreePreviewDef as any).previewConstructor(uri, panel) as any;
		const trees = [
			{ id: "<Shared focuses>", focuses: {}, inlayWindows: [], warnings: [], isSharedFocues: true },
			{ id: "usa_tree", focuses: { a: { id: "a", x: 0, y: 0 } }, inlayWindows: [], warnings: [], isSharedFocues: false },
		] as unknown as FocusTree[];

		const firstTrees = focusTreesToDisplay(trees);
		const first = preview.treeFingerprintsFor(firstTrees, standardFocusTreeLayout);
		const secondTrees = focusTreesToDisplay(trees);

		assert.strictEqual(secondTrees, firstTrees);
		assert.strictEqual(preview.treeFingerprintsFor(secondTrees, standardFocusTreeLayout), first);
	});
});
