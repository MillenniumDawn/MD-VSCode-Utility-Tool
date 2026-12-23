import * as assert from "assert";
import { mock } from "node:test";
import { eventPreviewDef } from "../../../../previewdef/event";
import * as fileloader from "../../../../util/fileloader";
import * as imagecache from "../../../../util/image/imagecache";
import * as imagedecoder from "../../../../util/image/imagedecoder";
import * as vsccommon from "../../../../util/vsccommon";
import { handOver } from "../../host";
import { makeZeroPng, pngHeader } from "../../png";

const relative = "events/test.txt";

const events = `add_namespace = test
country_event = { id = test.1 title = test.1.t picture = GFX_good }
country_event = { id = test.2 title = test.2.t picture = GFX_broken }
country_event = { id = test.3 title = test.3.t picture = GFX_no_texture }
country_event = { id = test.4 title = test.4.t picture = GFX_no_sprite }
`;

const sprite = (name: string, texture: string) => `spriteType = { name = "${name}" texturefile = "${texture}" }`;
const gfx = `spriteTypes = {
	${sprite("GFX_good", "gfx/good.png")}
	${sprite("GFX_broken", "gfx/broken.dds")}
	${sprite("GFX_no_texture", "gfx/gone.dds")}
}`;

// A DDS header declaring a 217x172 picture with no pixels behind it.
function headerOnlyDds(): Buffer {
	const buffer = Buffer.alloc(128);
	buffer.write("DDS ");
	buffer.writeUInt32LE(124, 4);
	buffer.writeUInt32LE(172, 12);
	buffer.writeUInt32LE(217, 16);
	return buffer;
}

interface EventNode {
	kind: string;
	eventId: string;
	picture?: { key: string; width: number; height: number };
}

describe("previewdef/event pictures", () => {
	let posts: any[];
	let listeners: ((message: unknown) => void)[];
	let page: any;
	let preview: any;
	let modified: Record<string, number>;

	const uriOf = (path: string) => ({ scheme: "file", path, fsPath: path, toString: () => path });
	const document = { uri: uriOf(`/mod/${relative}`), getText: () => events };

	beforeEach(() => {
		posts = [];
		listeners = [];
		modified = {};
		imagecache._clearImageCachesForTest();
		const files: Record<string, Buffer> = {
			"interface/eventpictures.gfx": Buffer.from(gfx),
			"gfx/good.png": makeZeroPng([pngHeader(4, 3, 0)], 3 * (4 * 4 + 1)),
			"gfx/broken.dds": headerOnlyDds(),
		};
		const disposable = { dispose: () => undefined };
		handOver({
			EventEmitter: class {
				event = () => disposable;
				fire() {}
				dispose() {}
			},
			Disposable: { from: () => disposable },
			workspace: { getConfiguration: () => ({}), onDidChangeConfiguration: () => disposable },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) },
		} as any);
		const token = async (uri: any) => (uri ? `${uri.path}@${modified[uri.path] ?? 0}` : "");
		mock.method(vsccommon, "getRelativePathInWorkspace", () => relative);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => (files[path] ? uriOf(path) : undefined));
		mock.method(fileloader, "readFileFromModOrHOI4", async (path: string) => {
			assert.ok(files[path], `the fixture has no ${path}`);
			return [files[path], uriOf(path)];
		});
		mock.method(fileloader, "expiryToken", token);
		mock.method(fileloader, "hoiFileExpiryToken", async (path: string) => token(uriOf(path)));
		page = {
			visible: true,
			webview: {
				html: "",
				cspSource: "",
				asWebviewUri: (uri: unknown) => uri,
				postMessage: async (message: unknown) => {
					posts.push(message);
					return true;
				},
				onDidReceiveMessage: (listener: (message: unknown) => void) => {
					listeners.push(listener);
					return disposable;
				},
			},
			onDidChangeViewState: () => disposable,
			onDidDispose: () => disposable,
		};
		preview = new (eventPreviewDef as any).previewConstructor(uriOf(`/mod/${relative}`), page);
	});

	afterEach(async () => {
		// Decoding the DDS starts a worker; the pool is shared with the decoder's own tests, and
		// with every later file that cuts a sprite's frames, so it is left disabled.
		await imagedecoder._terminateImageWorkerForTest();
		imagedecoder._resetImageWorkerPathForTest();
		mock.restoreAll();
		imagecache._clearImageCachesForTest();
	});

	const picturesOf = (nodes: EventNode[]) =>
		Object.fromEntries(nodes.filter((n) => n.kind === "event").map((n) => [n.eventId, n.picture]));

	async function open() {
		await preview.initializePanelContent(document);
		const script = /window\.eventGraph = (.*?);<\/script>/.exec(page.webview.html);
		assert.ok(script, page.webview.html);
		return picturesOf(JSON.parse(script![1]!).nodes);
	}

	// Sends what the page sends, and waits for whatever the host posts back.
	function ask(key: string): Promise<void> {
		return new Promise((resolve) => {
			page.webview.postMessage = async (message: unknown) => {
				posts.push(message);
				resolve();
				return true;
			};
			listeners.forEach((listener) => listener({ command: "eventPicture", key }));
		});
	}

	it("puts each picture's size in the page and none of its image", async () => {
		const decode = mock.method(imagecache, "getSpriteByGfxName");
		const pictures = await open();

		assert.deepStrictEqual([pictures["test.1"]!.width, pictures["test.1"]!.height], [4, 3]);
		assert.deepStrictEqual([pictures["test.2"]!.width, pictures["test.2"]!.height], [217, 172]);
		assert.strictEqual(pictures["test.3"], undefined, "no texture, so no popup");
		assert.strictEqual(pictures["test.4"], undefined, "no sprite, so no popup");
		assert.ok(!page.webview.html.includes("data:image"));
		assert.strictEqual(decode.mock.callCount(), 0);
	});

	it("answers a request with the decoded picture, and with null when it cannot be decoded", async () => {
		const pictures = await open();
		for (const id of ["test.1", "test.2"]) {
			await ask(pictures[id]!.key);
		}

		assert.strictEqual(posts.length, 2);
		assert.deepStrictEqual([posts[0].type, posts[0].key], ["eventPicture", pictures["test.1"]!.key]);
		assert.ok(posts[0].uri.startsWith("data:image/png;base64,"));
		assert.deepStrictEqual(posts[1], { type: "eventPicture", key: pictures["test.2"]!.key, uri: null });
	});

	it("ignores a key the page was never given", async () => {
		await open();
		await preview.sendPicture("GFX_good@1");
		await preview.sendPicture("GFX_good");
		assert.deepStrictEqual(posts, []);
	});

	it("skips an unchanged render, and posts a new key when the texture changes", async () => {
		const before = await open();
		await preview.onDocumentChange(document, true);
		assert.strictEqual(posts.length, 0);

		modified["gfx/good.png"] = 1;
		await preview.onDocumentChange(document, true);
		assert.strictEqual(posts.length, 1);
		assert.strictEqual(posts[0].type, "updateBody");
		const after = picturesOf(posts[0].data.eventGraph.nodes);
		assert.notStrictEqual(after["test.1"]!.key, before["test.1"]!.key);
		assert.strictEqual(after["test.2"]!.key, before["test.2"]!.key);

		posts.length = 0;
		await preview.sendPicture(before["test.1"]!.key);
		assert.deepStrictEqual(posts, [], "the older version is no longer asked for");
		await preview.sendPicture(after["test.1"]!.key);
		assert.strictEqual(posts.length, 1);
	});

	it("posts nothing to a panel closed while the picture was decoding", async () => {
		const pictures = await open();
		let finish = () => {};
		mock.method(imagecache, "getSpriteByGfxName", () => new Promise<undefined>((resolve) => {
			finish = () => resolve(undefined);
		}));
		const sending = preview.sendPicture(pictures["test.1"]!.key);
		preview.dispose();
		finish();
		await sending;
		assert.deepStrictEqual(posts, []);
	});
});
