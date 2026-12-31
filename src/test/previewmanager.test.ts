import * as assert from "assert";
import * as vscode from "vscode";
import { PreviewManager } from "../previewdef/previewmanager";
import { PreviewBase } from "../previewdef/previewbase";
import { previewFiles } from "../previewdef/definition";
import { contextContainer } from "../context";
import { stubVscode, restoreVscodeStubs } from "./_vscode_stub";
import { refreshFeatureFlags } from "../util/featureflags";

// PreviewManager wires itself up through vscode.window.registerWebviewPanelSerializer and drives
// panel disposal from vscode.workspace.WebviewPanelSerializer#deserializeWebviewPanel. Both were
// unstubbed before this suite (createWebviewPanel/registerWebviewPanelSerializer didn't exist on the
// stub at all), so importing previewmanager.ts under mocha threw the moment register() or
// deserializeWebviewPanel ran. These tests drive that dispatch/disposal logic directly, without
// constructing a real preview (which pulls in a loader + content builder per file type).
describe("previewdef/previewmanager PreviewManager", function () {
	afterEach(function () {
		restoreVscodeStubs();
	});

	it("asks every preview in previewFiles, each under its own name, in that order", function () {
		const manager = new PreviewManager() as any;
		assert.deepStrictEqual(
			manager._previewProviders.map((provider: { type: string }) => provider.type),
			Object.keys(previewFiles),
		);
	});

	it("register() installs a webview panel serializer and tears it down on dispose", function () {
		let registered: { viewType: string; serializer: unknown } | undefined;
		let serializerDisposed = false;
		stubVscode({
			registerWebviewPanelSerializer: (viewType: string, serializer: unknown) => {
				registered = { viewType, serializer };
				return { dispose: () => { serializerDisposed = true; } };
			},
		});

		const manager = new PreviewManager();
		const subscription = manager.register();

		assert.ok(registered);
		assert.strictEqual(registered?.serializer, manager);

		subscription.dispose();
		assert.strictEqual(serializerDisposed, true);
	});

	it("deserializeWebviewPanel disposes the panel when the saved state carries no uri", async function () {
		const manager = new PreviewManager();
		let disposed = false;
		const panel = { dispose: () => { disposed = true; } };

		await manager.deserializeWebviewPanel(panel as any, {});

		assert.strictEqual(disposed, true);
	});

	it("deserializeWebviewPanel disposes the panel when the document can't be found after reopening", async function () {
		const manager = new PreviewManager();
		let disposed = false;
		const panel = { dispose: () => { disposed = true; } };

		await manager.deserializeWebviewPanel(panel as any, { uri: "file:///tmp/gone.gfx" });

		assert.strictEqual(disposed, true);
	});

	it("deserializeWebviewPanel disposes the panel when no preview provider matches the reopened file", async function () {
		const uri = vscode.Uri.parse("file:///tmp/notes.md");
		const document = { uri, getText: () => "just some text" };
		stubVscode({ textDocuments: [document] });

		const manager = new PreviewManager();
		let disposed = false;
		const panel = { dispose: () => { disposed = true; } };

		await manager.deserializeWebviewPanel(panel as any, { uri: uri.toString() });

		assert.strictEqual(disposed, true);
	});

	// A preview the manager can open without pulling in a real loader: the provider claims every
	// document and its "preview" only records the panel it was handed.
	function fakeProvider(): { type: string; canPreview: () => number; previewConstructor: any } {
		return {
			type: "fake",
			canPreview: () => 0,
			previewConstructor: class {
				public panel: any;
				constructor(_uri: vscode.Uri, panel: any) { this.panel = panel; }
				onDispose() { return { dispose() {} }; }
				onDependencyChanged() { return { dispose() {} }; }
				async initializePanelContent() { return undefined; }
			},
		};
	}

	function panelStub(options: any) {
		return {
			webview: { html: "", options, cspSource: "", asWebviewUri: (u: unknown) => u, postMessage: async () => true, onDidReceiveMessage: () => ({ dispose() {} }) },
			iconPath: undefined,
			onDidDispose: () => ({ dispose() {} }),
			reveal() {},
			dispose() {},
		};
	}

	describe("webview options", function () {
		async function silenceExpectedRenderErrors<T>(action: () => Promise<T>): Promise<T> {
			const previous = console.error;
			console.error = () => undefined;
			try {
				const result = await action();
				await new Promise<void>((resolve) => setImmediate(resolve));
				return result;
			} finally {
				console.error = previous;
			}
		}

		const extensionUri = vscode.Uri.file("/ext");
		const uri = vscode.Uri.parse("file:///tmp/focus.txt");
		let previous: typeof contextContainer.current;

		beforeEach(function () {
			previous = contextContainer.current;
			contextContainer.current = { extensionUri, extensionMode: vscode.ExtensionMode.Test } as any;
			stubVscode({ textDocuments: [{ uri, getText: () => "" }] });
		});

		afterEach(function () {
			contextContainer.current = previous;
		});

		it("disposes a new panel and reports a constructor failure", async function () {
			let disposed = false;
			let message = "";
			const panel = panelStub({});
			panel.dispose = () => { disposed = true; };
			stubVscode({ textDocuments: [{ uri, getText: () => "" }], createWebviewPanel: () => panel, showErrorMessage: (text: string) => { message = text; return Promise.resolve(undefined); } });
			const manager = new PreviewManager() as any;
			manager._previewProviders = [{ type: "fake", canPreview: () => 0, previewConstructor: class { constructor() { throw new Error("File is not on disk"); } } }];
			await silenceExpectedRenderErrors(() => manager.showPreview(uri));
			assert.strictEqual(disposed, true);
			assert.match(message, /File is not on disk/);
			assert.strictEqual(manager._previews[uri.toString()], undefined);
		});

		it("keeps an ordinary preview open after its first render fails", async function () {
			let disposed = false;
			const panel = panelStub({});
			panel.dispose = () => { disposed = true; };
			stubVscode({ textDocuments: [{ uri, getText: () => "" }], createWebviewPanel: () => panel });
			const manager = new PreviewManager();
			(manager as any)._previewProviders = [{
				type: "event",
				canPreview: () => 0,
				previewConstructor: class extends PreviewBase {
					protected getContent(_document: vscode.TextDocument): Promise<string> {
						return Promise.reject(new Error("initial render failed"));
					}
				},
			}];

			await silenceExpectedRenderErrors(() => (manager as any).showPreviewImpl(uri));

			assert.strictEqual(disposed, false);
			assert.match(panel.webview.html, /class="preview-loading" role="status"/);
		});

		it("keeps a restored preview open after its first render fails", async function () {
			let disposed = false;
			const panel = panelStub({});
			panel.dispose = () => { disposed = true; };
			stubVscode({ textDocuments: [{ uri, getText: () => "" }] });
			const manager = new PreviewManager();
			(manager as any)._previewProviders = [{
				type: "event",
				canPreview: () => 0,
				previewConstructor: class extends PreviewBase {
					protected getContent(_document: vscode.TextDocument): Promise<string> {
						return Promise.reject(new Error("initial render failed"));
					}
				},
			}];

			await silenceExpectedRenderErrors(() => manager.deserializeWebviewPanel(panel as any, { uri: uri.toString() }));

			assert.strictEqual(disposed, false);
			assert.match(panel.webview.html, /class="preview-loading" role="status"/);
		});

		for (const restored of [false, true]) {
			it(`returns before the ${restored ? "restored" : "ordinary"} preview finishes its first render`, async function () {
				let releaseRender!: (html: string) => void;
				const content = new Promise<string>((resolve) => { releaseRender = resolve; });
				const panel = panelStub({});
				stubVscode({ createWebviewPanel: () => panel });
				const manager = new PreviewManager();
				(manager as any)._previewProviders = [{
					type: "event",
					canPreview: () => 0,
					previewConstructor: class extends PreviewBase {
						protected getContent(): Promise<string> { return content; }
					},
				}];
				const opened = restored
					? manager.deserializeWebviewPanel(panel as any, { uri: uri.toString() })
					: (manager as any).showPreviewImpl(uri) as Promise<unknown>;
				try {
					const returned = await Promise.race([
						opened.then(() => true),
						new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
					]);
					assert.strictEqual(returned, true, "opening the panel must not wait for the render");
					assert.match(panel.webview.html, /class="preview-loading" role="status"/);
				} finally {
					releaseRender("rendered");
					await opened;
					await (manager as any)._previews[uri.toString()].renderQueue;
				}
				assert.strictEqual(panel.webview.html, "rendered");
			});
		}

		it("ignores the browser smoke option in production", async function () {
			contextContainer.current = { extensionUri, extensionMode: vscode.ExtensionMode.Production } as any;
			let receivedSmokeFlag: boolean | undefined;
			let waits = 0;
			const manager = new PreviewManager() as any;
			manager._previewProviders = [{
				...fakeProvider(),
				type: "event",
				previewConstructor: class {
					constructor(_uri: vscode.Uri, _panel: any, browserSmoke: boolean) {
						receivedSmokeFlag = browserSmoke;
					}
					onDispose() { return { dispose() {} }; }
					onDependencyChanged() { return { dispose() {} }; }
					async initializePanelContent() {}
					async waitForBrowserSmokeRender() { waits++; return []; }
				},
			}];

			const result = await manager.showPreview(uri, { browserSmoke: true });

			assert.strictEqual(receivedSmokeFlag, false);
			assert.strictEqual(waits, 0);
			assert.strictEqual(result, undefined);
		});

		it("still propagates first-render errors for the opted-in browser smoke", async function () {
			const panel = panelStub({});
			stubVscode({ textDocuments: [{ uri, getText: () => "" }], createWebviewPanel: () => panel });
			const manager = new PreviewManager();
			(manager as any)._previewProviders = [{
				type: "event",
				canPreview: () => 0,
				previewConstructor: class extends PreviewBase {
					protected getContent(_document: vscode.TextDocument): Promise<string> {
						return Promise.reject(new Error("initial render failed"));
					}
				},
			}];

			await silenceExpectedRenderErrors(() => assert.rejects(
				(manager as any).showPreviewImpl(uri, undefined, { browserSmoke: true }),
				/initial render failed/,
			));
		});

		it("creates the panel with localResourceRoots scoped to the extension folder", async function () {
			let captured: any;
			stubVscode({
				createWebviewPanel: (_viewType, _title, _showOptions, options) => {
					captured = options;
					return panelStub(options);
				},
			});
			const manager = new PreviewManager();
			(manager as any)._previewProviders = [fakeProvider()];

			await (manager as any).showPreview(uri);

			assert.ok(captured, "createWebviewPanel was called");
			assert.strictEqual(captured.enableScripts, true);
			assert.deepStrictEqual(captured.localResourceRoots, [extensionUri]);
		});

		it("waits for the browser DOM acknowledgement only for an opted-in event preview", async function () {
			let receivedSmokeFlag: boolean | undefined;
			const provider = {
				...fakeProvider(),
				type: "event",
				previewConstructor: class {
					constructor(_uri: vscode.Uri, _panel: any, browserSmoke: boolean) {
						receivedSmokeFlag = browserSmoke;
					}
					onDispose() { return { dispose() {} }; }
					onDependencyChanged() { return { dispose() {} }; }
					async initializePanelContent() {}
					async waitForBrowserSmokeRender() { return ["browser_smoke.1"]; }
				},
			};
			const manager = new PreviewManager() as any;
			manager._previewProviders = [provider];
			const result = await manager.showPreviewImpl(uri, panelStub({ enableScripts: true }), { browserSmoke: true });

			assert.strictEqual(receivedSmokeFlag, true);
			assert.deepStrictEqual(result, ["browser_smoke.1"]);
		});

		it("scopes a restored panel's localResourceRoots to the extension folder", async function () {
			const panel = panelStub({ enableScripts: true });
			const manager = new PreviewManager();
			(manager as any)._previewProviders = [fakeProvider()];

			await manager.deserializeWebviewPanel(panel as any, { uri: uri.toString() });

			assert.strictEqual(panel.webview.options.enableScripts, true);
			assert.deepStrictEqual(panel.webview.options.localResourceRoots, [extensionUri]);
		});
	});

	describe("dependency subscriptions", function () {
		it("shares one entry between previews with the same dependency and drops it when both leave", function () {
			const manager = new PreviewManager() as any;
			const subscriptions: Map<string, unknown> = manager._updateSubscriptions;
			const first = { name: "first" };
			const second = { name: "second" };

			manager.addPreviewToSubscription(first, ["common/x.txt", "gfx/", "common/md_formats/*"]);
			manager.addPreviewToSubscription(second, ["Common/X.txt"]);

			// The two spellings of common/x.txt are one entry, as the match itself ignores case.
			assert.strictEqual(subscriptions.size, 3);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/md_formats/new.txt"), [first]);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/other/new.txt"), []);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/x.txt"), [first, second]);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/gfx/"), [first]);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/y.txt"), []);

			manager.removePreviewFromSubscription(first);
			assert.strictEqual(subscriptions.size, 1);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/x.txt"), [second]);

			manager.removePreviewFromSubscription(second);
			assert.strictEqual(subscriptions.size, 0);
		});

		it("lists a preview once when an edit matches several of its dependencies", function () {
			const manager = new PreviewManager() as any;
			const technology = { name: "technology" };
			const other = { name: "other" };

			manager.addPreviewToSubscription(technology, [
				"common/units/equipment/infantry.txt",
				"common/units/equipment/air/jet.txt",
				"common/units/equipment/*",
				"common/units/equipment/*/*",
			]);
			manager.addPreviewToSubscription(other, ["common/units/equipment/*"]);

			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/units/equipment/infantry.txt"), [technology, other]);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/units/equipment/air/jet.txt"), [technology]);
			assert.deepStrictEqual(manager.getPreviewItemsNeedsUpdate("file:///mod/common/units/equipment/air/new.txt"), [technology]);
		});

		it("watches external .txt and .gfx additions and deletions for dependency refreshes", function () {
			let created: ((uri: vscode.Uri) => void) | undefined;
			let deleted: ((uri: vscode.Uri) => void) | undefined;
			let disposed = false;
			stubVscode({
				createFileSystemWatcher: (glob, ignoreCreate, ignoreChange, ignoreDelete) => {
					assert.strictEqual(glob, '**/*.{txt,[gG][fF][xX]}');
					assert.deepStrictEqual([ignoreCreate, ignoreChange, ignoreDelete], [false, true, false]);
					return {
						onDidCreate: (handler: (uri: vscode.Uri) => void) => { created = handler; return { dispose: () => undefined }; },
						onDidDelete: (handler: (uri: vscode.Uri) => void) => { deleted = handler; return { dispose: () => undefined }; },
						dispose: () => { disposed = true; },
					};
				},
			});
			const manager = new PreviewManager() as any;
			const updated: string[] = [];
			let refreshed = 0;
			manager.updatePreviewItemsInSubscription = (uri: vscode.Uri) => updated.push(uri.toString());
			manager.refreshPreviews = Object.assign(() => { refreshed++; }, { cancel: () => undefined });
			const subscription = manager.register();
			const file = vscode.Uri.parse('file:///mod/common/md_formats/new.txt');
			const companion = vscode.Uri.parse('file:///mod/interface/window.gfx');
			const mixedCase = vscode.Uri.parse('file:///mod/interface/window.GfX');
			created!(file);
			deleted!(file);
			created!(companion);
			deleted!(companion);
			created!(mixedCase);
			deleted!(mixedCase);
			assert.deepStrictEqual(updated, [file.toString(), file.toString()]);
			assert.strictEqual(refreshed, 4);
			subscription.dispose();
			assert.strictEqual(disposed, true);
		});

		it("routes created and deleted dependency files through the refresh path", function () {
			const manager = new PreviewManager() as any;
			const updated: string[] = [];
			manager.updatePreviewItemsInSubscription = (uri: vscode.Uri) => updated.push(uri.toString());
			const file = vscode.Uri.parse("file:///mod/common/md_formats/new.txt");
			manager.onFilesChanged({ files: [file] });
			manager.onFilesChanged({ files: [file] });
			assert.deepStrictEqual(updated, [file.toString(), file.toString()]);
		});
	});

	// Event, technology, idea and decision previews are chosen from what the file says, not where it
	// lives, so the Preview button has to follow edits as well as editor switches.
	describe("preview context keys", function () {
		const activeUri = vscode.Uri.parse("file:///mod/common/scratch.txt");
		const otherUri = vscode.Uri.parse("file:///mod/common/other.txt");

		function textDocument(uri: vscode.Uri, text: string) {
			const document = { uri, text, getText: () => document.text };
			return document;
		}

		function contentProvider() {
			return {
				type: "event",
				displayName: () => "Event tree (events/*.txt)",
				canPreview: (document: { getText(): string }) => document.getText().includes("country_event") ? 0 : undefined,
				previewConstructor: fakeProvider().previewConstructor,
			};
		}

		function shouldShow(): unknown {
			return contextContainer.contextValue.shouldShowMdHoi4Preview;
		}

		let active: ReturnType<typeof textDocument>;
		let other: ReturnType<typeof textDocument>;
		let onChange: ((e: unknown) => void) | undefined;
		let manager: any;
		let subscription: vscode.Disposable;

		beforeEach(function () {
			active = textDocument(activeUri, "");
			other = textDocument(otherUri, "");
			onChange = undefined;
			stubVscode({
				activeTextEditor: { document: active },
				textDocuments: [active, other],
				onDidChangeTextDocument: (handler: any, thisArg?: any) => {
					onChange = (e) => handler.call(thisArg, e);
					return { dispose() {} };
				},
			});
			manager = new PreviewManager();
			manager._previewProviders = [contentProvider()];
			subscription = manager.register();
		});

		afterEach(function () {
			subscription.dispose();
		});

		function edit(document: ReturnType<typeof textDocument>, text: string): void {
			document.text = text;
			onChange?.({ document, contentChanges: [{ text }] });
			manager.refreshActiveEditorContext.flush();
		}

		it("shows the button once previewable content is typed into the active editor", function () {
			assert.strictEqual(shouldShow(), false);

			edit(active, "country_event = { id = x.1 }");

			assert.strictEqual(shouldShow(), true);
			assert.strictEqual(contextContainer.contextValue.mdHoi4PreviewType, "event");
		});

		it("hides the button again once that content is deleted", function () {
			edit(active, "country_event = { id = x.1 }");
			edit(active, "");

			assert.strictEqual(shouldShow(), false);
			assert.strictEqual(contextContainer.contextValue.mdHoi4PreviewType, "");
		});

		it("ignores edits to a document that is not in the active editor", function () {
			edit(other, "country_event = { id = x.1 }");

			assert.strictEqual(shouldShow(), false);
		});

		it("keeps the active editor's button when a preview is refused for another file", async function () {
			edit(active, "country_event = { id = x.1 }");

			await manager.showPreview(otherUri);

			assert.strictEqual(shouldShow(), true);
		});
	});

	// The message used to interpolate the provider ids, so the reader was told the valid types
	// were "focustree, gfx, technology, ...". Issue #203.
	describe("the message for a file nothing can preview", function () {
		async function messageFor(text: string, configuration?: Record<string, unknown>) {
			let shown: string | undefined;
			const uri = vscode.Uri.file("/ws/notes.txt");
			const document = {
				uri,
				isClosed: false,
				getText: () => text,
			} as unknown as vscode.TextDocument;
			stubVscode({
				textDocuments: [document],
				showInformationMessage: async (message: string) => {
					shown = message;
					return undefined;
				},
				...(configuration ? { configuration } : {}),
			});
			if (configuration) {
				refreshFeatureFlags();
			}

			const manager = new PreviewManager() as any;
			await manager.showPreviewImpl(uri);
			return shown;
		}

		afterEach(function () {
			restoreVscodeStubs();
			refreshFeatureFlags();
		});

		it("names the paths each preview recognises, not the internal ids", async function () {
			const shown = await messageFor("nothing here matches a preview");

			assert.ok(shown, "no message was shown");
			assert.ok(
				shown!.includes("common/national_focus"),
				`the message does not name the focus tree path: ${shown}`,
			);
			assert.ok(
				!/\bfocustree\b/.test(shown!),
				`the message still shows the raw provider id: ${shown}`,
			);
		});

		it("leaves out a preview whose feature flag is off", async function () {
			const shown = await messageFor("nothing here matches a preview", {
				ideaPreview: false,
			});

			assert.ok(shown, "no message was shown");
			assert.ok(
				!shown!.includes("common/ideas"),
				`the message offers the ideas preview while it is off: ${shown}`,
			);
		});
	});
});
