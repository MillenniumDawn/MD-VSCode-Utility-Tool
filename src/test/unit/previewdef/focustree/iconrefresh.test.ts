import * as assert from "assert";
import { mock } from "node:test";
import { posix } from "path";
import type * as vscode from "vscode";
import { focusTreePreviewDef } from "../../../../previewdef/focustree";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import { _clearImageCachesForTest } from "../../../../util/image/imagecache";
import { settle } from "../../async";
import { handOver } from "../../host";
import { makeZeroPng, pngHeader } from "../../png";

const TREE = "common/national_focus/tree.txt";
const GFX = "interface/goals.gfx";

class FakeUri {
	readonly scheme = "memfs";
	constructor(readonly path: string, readonly fragment = "") {}
	get fsPath() { return this.path; }
	with(change: { fragment?: string }) { return new FakeUri(this.path, change.fragment ?? this.fragment); }
	toString() { return `memfs:${this.path}${this.fragment && "#" + this.fragment}`; }
	static parse = (value: string) => new FakeUri(value.replace(/^\w+:/, ""));
	static joinPath = (base: FakeUri, ...parts: string[]) => new FakeUri(posix.join(base.path, ...parts));
}

// Told apart in the CSS by its size, which is part of the encoded bytes.
const picture = (width: number) => makeZeroPng([pngHeader(width, 1, 0)], width * 4 + 1);
const sprite = (texture: string) => `spriteTypes = { spriteType = { name = GFX_goal texturefile = "${texture}" } }`;

// A picture or a .gfx written by another program tells the editor nothing, so an open tree notices it
// the next time the tree itself is edited.
describe("previewdef/focustree icons after an edit", () => {
	const disposable = { dispose: () => undefined };
	// Later in every test than in the one before, so that nothing remembered from that one is current.
	let now = Date.now();
	let files: Map<string, { content: Buffer; mtime: number }>;
	let document: { uri: vscode.Uri; getText(): string };
	let text: string;
	let icons: string[];

	function write(path: string, content: Buffer | string): void {
		files.set(`/mod/${path}`, { content: Buffer.from(content), mtime: (files.get(`/mod/${path}`)?.mtime ?? 0) + 1 });
	}

	const find = (uri: FakeUri) => {
		const file = files.get(uri.path);
		if (!file) {
			throw new Error(`ENOENT ${uri.path}`);
		}
		return file;
	};

	async function open(gfxIndex: boolean) {
		const uri = new FakeUri(`/mod/${TREE}`) as unknown as vscode.Uri;
		document = { uri, getText: () => text };
		handOver({
			Uri: FakeUri,
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			EventEmitter: class { event = () => disposable; fire() {} dispose() {} },
			Disposable: { from: () => disposable },
			ProgressLocation: { Notification: 15 },
			window: {
				createOutputChannel: () => ({ appendLine: () => undefined }),
				withProgress: (_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: false }),
			},
			workspace: {
				workspaceFolders: [{ uri: new FakeUri("/mod") }],
				getWorkspaceFolder: () => ({ uri: new FakeUri("/mod") }),
				textDocuments: [document],
				getConfiguration: () => ({ gfxIndex, sharedFocusIndex: false, useConditionInFocus: true, focusTreeLayout: "standard" }),
				onDidChangeConfiguration: () => disposable,
				fs: {
					stat: async (uri: FakeUri) => [...files.keys()].some(path => path.startsWith(`${uri.path}/`))
						? { type: 2, ctime: 0, mtime: 0, size: 0 }
						: { type: 1, ctime: 0, mtime: find(uri).mtime, size: 1 },
					readFile: async (file: FakeUri) => find(file).content,
					readDirectory: async (folder: FakeUri) => [...files.keys()]
						.filter(path => posix.dirname(path) === folder.path)
						.map(path => [posix.basename(path), 1]),
				},
			},
		} as never);
		refreshFeatureFlags();

		const listeners: ((message: unknown) => void)[] = [];
		const panel = {
			visible: true,
			onDidChangeViewState: () => disposable,
			onDidDispose: () => disposable,
			webview: {
				cspSource: "",
				asWebviewUri: (file: unknown) => file,
				set html(_page: string) { listeners.forEach(listener => listener({ command: "ready" })); },
				onDidReceiveMessage: (listener: (message: unknown) => void) => { listeners.push(listener); return disposable; },
				postMessage: async (message: { type: string; css: string }) => {
					if (message.type === "iconStyles") {
						icons.push(message.css);
					}
					return true;
				},
			},
		};
		const preview = new (focusTreePreviewDef as any).previewConstructor(uri, panel);
		await preview.initializePanelContent(document);
		// The first icons follow the page on their own, with nothing to await.
		for (let round = 0; icons.length === 0 && round < 1000; round++) {
			await settle();
		}
		return async (edit: (text: string) => string, dependencyChanged = false) => {
			// Past the time for which a file's last stat is trusted.
			mock.timers.tick(1000);
			icons = [];
			text = edit(text);
			await preview.onDocumentChange(document, dependencyChanged);
			return icons;
		};
	}

	async function forgetFiles(): Promise<void> {
		gfxindex.__resetGfxIndexForTests();
		_clearImageCachesForTest();
		await fileloader.clearDlcZipCache();
	}

	beforeEach(async () => {
		now += 3600 * 1000;
		mock.timers.enable({ apis: ["Date"], now });
		await forgetFiles();
		files = new Map();
		icons = [];
		text = "focus_tree = { id = tree focus = { id = goal icon = GFX_goal x = 0 y = 0 } }";
		write(TREE, text);
		write("interface/nationalfocusview.gfx", "spriteTypes = { }");
		write(GFX, sprite("gfx/goal.png"));
		write("gfx/goal.png", picture(1));
		write("gfx/other.png", picture(3));
	});

	afterEach(async () => {
		mock.timers.reset();
		await forgetFiles();
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
	});

	const shows = (css: string[], width: number) => {
		assert.strictEqual(css.length, 1);
		assert.ok(css[0]!.includes(picture(width).toString("base64")), `no picture ${width} in ${css[0]}`);
	};
	const edits: Record<string, (text: string) => string> = {
		"moves a focus": source => source.replace(/x = (\d)/, (_match, x) => `x = ${Number(x) + 1}`),
		"changes nothing in the page": source => source + "\n# note",
	};

	it("finds a sprite in a .gfx that was created a moment ago, before the index has read it", async () => {
		files.delete(`/mod/${GFX}`);
		const apply = await open(true);
		assert.ok(!icons[0]!.includes("data:image/png"));

		write(GFX, sprite("gfx/goal.png"));
		gfxindex.__testHandlers.onCreateFiles({ files: [new FakeUri(`/mod/${GFX}`) as unknown as vscode.Uri] });
		shows(await apply(source => source, true), 1);
	});

	for (const gfxIndex of [true, false]) {
		for (const [name, edit] of Object.entries(edits)) {
			it(`shows a replaced picture and an edited .gfx after an edit that ${name}, GFX index ${gfxIndex ? "on" : "off"}`, async () => {
				const apply = await open(gfxIndex);
				shows(icons, 1);

				write("gfx/goal.png", picture(2));
				shows(await apply(edit), 2);

				write(GFX, sprite("gfx/other.png"));
				shows(await apply(edit), 3);

				files.delete("/mod/gfx/other.png");
				const [css] = await apply(edit);
				assert.ok(css && !css.includes("data:image/png"), css);
			});

			it(`sends no icons again after an edit that ${name} when they are still right, GFX index ${gfxIndex ? "on" : "off"}`, async () => {
				const apply = await open(gfxIndex);
				write("gfx/unrelated.png", picture(4));
				assert.deepStrictEqual(await apply(edit), []);
			});
		}
	}
});
