import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { Commands } from "../../../constants";
import { PreviewManager } from "../../../previewdef/previewmanager";
import { clearInstallPathCache, setInstallPathUri } from "../../../util/installpath";
import { publishParentMods, resetParentModsForTest, setResolvedDependencies } from "../../../util/parentmods";
import { handOver } from "../host";

const uriOf = (path: string) => ({ scheme: "file", path, fsPath: path, toString: () => `file://${path}` }) as vscode.Uri;

const TREE = "/ws/common/national_focus/tree.txt";
const EVENTS = "/ws/events/events.txt";

// Which open previews are rendered again when a file they read may now come from somewhere else.
describe("previewdef/previewmanager refresh", () => {
	const disposable = { dispose: () => undefined };
	// What the manager subscribed to, by the name of the event.
	let handlers: Record<string, (event: unknown) => void>;
	let textDocuments: vscode.TextDocument[];
	let renders: string[];
	let registration: vscode.Disposable;

	class FakePreview {
		constructor(readonly uri: vscode.Uri) {}
		onDispose = () => disposable;
		// The tree lists a folder of scripts, the event file nothing.
		onDependencyChanged = (listener: (files: string[]) => void) => {
			listener(this.uri.path === TREE ? ["common/scripted_effects/*"] : []);
			return disposable;
		};
		initializePanelContent = async () => undefined;
		onDocumentChange = async (document: vscode.TextDocument, dependencyChanged: boolean) => {
			assert.strictEqual(document.uri, this.uri);
			assert.strictEqual(dependencyChanged, true);
			renders.push(this.uri.path);
		};
	}

	beforeEach(async () => {
		mock.timers.enable({ apis: ["setTimeout", "Date"] });
		handlers = {};
		renders = [];
		textDocuments = [TREE, EVENTS].map(path => ({ uri: uriOf(path), getText: () => "" }) as vscode.TextDocument);
		const on = (name: string) => (handler: (event: unknown) => void, thisArg?: unknown) => {
			handlers[name] = handler.bind(thisArg);
			return disposable;
		};
		handOver({
			commands: { registerCommand: (name: string, handler: () => void, thisArg: unknown) => on(name)(handler, thisArg), executeCommand: async () => undefined },
			workspace: {
				textDocuments,
				workspaceFolders: [],
				getConfiguration: () => ({}),
				onDidCloseTextDocument: on("closed"),
				onDidChangeTextDocument: on("edited"),
				onDidCreateFiles: on("createdHere"),
				onDidDeleteFiles: on("deletedHere"),
				onDidChangeConfiguration: on("setting"),
				onDidChangeWorkspaceFolders: on("folders"),
				createFileSystemWatcher: () => ({ ...disposable, onDidCreate: on("created"), onDidDelete: on("deleted") }),
			},
			window: {
				createOutputChannel: () => ({ appendLine: () => undefined }),
				createWebviewPanel: () => ({ webview: {} }),
				onDidChangeActiveTextEditor: on("editor"),
				registerWebviewPanelSerializer: () => disposable,
			},
			ViewColumn: { Beside: -2 },
			Disposable: class {
				constructor(readonly dispose: () => void) {}
				static from = (...items: vscode.Disposable[]) => ({ dispose: () => items.forEach(item => item.dispose()) });
			},
		} as never);
		clearInstallPathCache();
		resetParentModsForTest();

		const manager = new PreviewManager();
		(manager as unknown as { _previewProviders: unknown[] })._previewProviders =
			[{ type: "event", canPreview: () => 0, previewConstructor: FakePreview }];
		registration = manager.register();
		textDocuments.forEach(document => handlers[Commands.Preview](document.uri));
	});

	afterEach(() => {
		registration.dispose();
		clearInstallPathCache();
		resetParentModsForTest();
		mock.timers.reset();
	});

	const changeSetting = (name: string) =>
		handlers.setting({ affectsConfiguration: (setting: string) => setting === `mdHoi4Utilities.${name}` });

	const changes: Record<string, () => void> = {
		"the game folder is set": () => changeSetting("installPath"),
		"the DLC setting is changed": () => changeSetting("loadDlcContents"),
		"the mod file is set": () => changeSetting("modFile"),
		"a game folder is picked": () => setInstallPathUri(uriOf("/game")),
		"the mod's dependencies resolve to a folder": () => {
			setResolvedDependencies([uriOf("/parent")], []);
			publishParentMods();
		},
		"a workspace folder is added": () => handlers.folders({}),
		"a .gfx file is created in the editor": () => handlers.createdHere({ files: [uriOf("/ws/interface/new.gfx")] }),
		"a .gfx file is deleted in the editor": () => handlers.deletedHere({ files: [uriOf("/ws/interface/old.gfx")] }),
		"a .gfx file appears on disk": () => handlers.created(uriOf("/ws/interface/new.GFX")),
		"a .gfx file disappears from disk": () => handlers.deleted(uriOf("/ws/interface/old.gfx")),
	};

	for (const [name, change] of Object.entries(changes)) {
		it(`renders every open preview again once when ${name}`, () => {
			change();
			mock.timers.tick(999);
			assert.deepStrictEqual(renders, []);

			mock.timers.tick(5000);
			assert.deepStrictEqual(renders, [TREE, EVENTS]);
		});
	}

	it("renders once for several of them at a time", () => {
		Object.values(changes).forEach(change => change());
		mock.timers.tick(5000);
		assert.deepStrictEqual(renders, [TREE, EVENTS]);
	});

	it("leaves the previews alone for a setting that moves no file, or a dependency nobody has", () => {
		changeSetting("previewLocalisation");
		setResolvedDependencies([], ["Lost Mod"]);
		publishParentMods();
		mock.timers.tick(5000);
		assert.deepStrictEqual(renders, []);
	});

	it("renders only the previews that list a new script file", () => {
		handlers.created(uriOf("/ws/common/scripted_effects/new.txt"));
		handlers.created(uriOf("/ws/common/ideas/new.txt"));
		mock.timers.tick(5000);
		assert.deepStrictEqual(renders, [TREE]);
	});

	it("passes over a preview whose file is no longer open", () => {
		textDocuments.shift();
		changeSetting("installPath");
		mock.timers.tick(5000);
		assert.deepStrictEqual(renders, [EVENTS]);
	});

	it("drops a waiting refresh when the extension stops", () => {
		changeSetting("installPath");
		registration.dispose();
		mock.timers.tick(5000);
		assert.deepStrictEqual(renders, []);
	});
});
