import * as assert from "assert";
import { mock } from "node:test";
import { characterPreviewDef } from "../../../../previewdef/character";
import { UserError } from "../../../../util/common";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as imagecache from "../../../../util/image/imagecache";
import * as vsccommon from "../../../../util/vsccommon";
import { handOver } from "../../host";
import { makeZeroPng, pngHeader } from "../../png";

const relative = "common/characters/TST.txt";

const characters = `characters = {
	TST_path = { portraits = { civilian = { large = "gfx/leaders/path.png" } } }
	TST_sprite = { portraits = { civilian = { large = GFX_sprite } } }
	TST_twin = { portraits = { civilian = { large = "gfx/leaders/path.png" } } }
	TST_broken = { portraits = { civilian = { large = "gfx/leaders/broken.dds" } } }
	TST_gone = { portraits = { civilian = { large = "gfx/leaders/gone.dds" } } }
}
`;

const gfx = `spriteTypes = { spriteType = { name = "GFX_sprite" texturefile = "gfx/leaders/sprite.png" } }`;

// A DDS header declaring a 156x210 picture with no pixels behind it.
function headerOnlyDds(): Buffer {
	const buffer = Buffer.alloc(128);
	buffer.write("DDS ");
	buffer.writeUInt32LE(124, 4);
	buffer.writeUInt32LE(210, 12);
	buffer.writeUInt32LE(156, 16);
	return buffer;
}

interface Card {
	characterId: string;
	portrait?: { key: string };
	portraitMissing: boolean;
}

describe("previewdef/character portraits", () => {
	let posts: any[];
	let listeners: ((message: unknown) => void)[];
	let page: any;
	let preview: any;
	let modified: Record<string, number>;

	const uriOf = (path: string) => ({ scheme: "file", path, fsPath: path, toString: () => path });
	const document = { uri: uriOf(`/mod/${relative}`), getText: () => characters };

	beforeEach(() => {
		posts = [];
		listeners = [];
		modified = {};
		imagecache._clearImageCachesForTest();
		const files: Record<string, Buffer> = {
			"interface/portraits.gfx": Buffer.from(gfx),
			"gfx/leaders/path.png": makeZeroPng([pngHeader(4, 3, 0)], 3 * (4 * 4 + 1)),
			"gfx/leaders/sprite.png": makeZeroPng([pngHeader(2, 2, 0)], 2 * (2 * 4 + 1)),
			"gfx/leaders/broken.dds": headerOnlyDds(),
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
		mock.method(gfxindex, "getGfxContainerFiles", async (names: (string | undefined)[]) =>
			names.includes("GFX_sprite") ? ["interface/portraits.gfx"] : []);
		mock.method(gfxindex, "getGfxContainerFile", async (name: string) =>
			name === "GFX_sprite" ? "interface/portraits.gfx" : undefined);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => (files[path] ? uriOf(path) : undefined));
		mock.method(fileloader, "readFileFromModOrHOI4", async (path: string) => {
			if (!files[path]) {
				throw new UserError(`the fixture has no ${path}`);
			}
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
		preview = new (characterPreviewDef as any).previewConstructor(uriOf(`/mod/${relative}`), page);
	});

	afterEach(() => {
		mock.restoreAll();
		imagecache._clearImageCachesForTest();
	});

	const cardsOf = (html: string): Card[] => {
		const script = /window\.characterPreview = (.*?);<\/script>/.exec(html);
		assert.ok(script, html);
		return JSON.parse(script![1]!).cards;
	};
	const keyOf = (cards: Card[], id: string) => cards.find((card) => card.characterId === id)?.portrait?.key;

	async function open(): Promise<Card[]> {
		await preview.initializePanelContent(document);
		return cardsOf(page.webview.html);
	}

	// Sends what the page sends, and waits for whatever the host posts back.
	function ask(id: string, keys: string[]): Promise<any> {
		return new Promise((resolve) => {
			page.webview.postMessage = async (message: unknown) => {
				posts.push(message);
				resolve(message);
				return true;
			};
			listeners.forEach((listener) => listener({ command: "characterPortraits", id, keys }));
		});
	}

	it("puts a key for each portrait in the page and none of its image", async () => {
		const getImage = mock.method(imagecache, "getImageByPath");
		const cards = await open();

		assert.ok(keyOf(cards, "TST_path"));
		assert.ok(keyOf(cards, "TST_sprite"));
		assert.strictEqual(keyOf(cards, "TST_twin"), keyOf(cards, "TST_path"));
		assert.ok(keyOf(cards, "TST_broken"), "a readable header is enough to promise a picture");
		assert.strictEqual(keyOf(cards, "TST_gone"), undefined);
		assert.strictEqual(cards.find((card) => card.characterId === "TST_gone")?.portraitMissing, true);
		assert.ok(!page.webview.html.includes("data:image"));
		assert.strictEqual(getImage.mock.callCount(), 0);
	});

	it("answers a request with each decoded portrait, and with null for one that cannot be decoded", async () => {
		const cards = await open();
		const keys = ["TST_path", "TST_sprite", "TST_broken"].map((id) => keyOf(cards, id)!);
		const answer = await ask("page:1", [...keys, "gfx/leaders/path.png@0"]);

		assert.strictEqual(answer.type, "characterPortraits");
		assert.strictEqual(answer.id, "page:1");
		const uris = answer.portraits.map((p: { uri: string | null }) => p.uri);
		assert.ok(uris[0].startsWith("data:image/png;base64,"));
		assert.ok(uris[1].startsWith("data:image/png;base64,"));
		assert.deepStrictEqual(uris.slice(2), [null, null], "an undecodable portrait, then a key the page was never given");
	});

	it("skips an unchanged render, and gives a portrait a new key when its texture changes", async () => {
		const before = await open();
		await preview.onDocumentChange(document, true);
		assert.strictEqual(posts.length, 0);

		modified["gfx/leaders/path.png"] = 1;
		await preview.onDocumentChange(document, true);
		assert.strictEqual(posts.length, 1);
		const after: Card[] = posts[0].data.characterPreview.cards;
		assert.notStrictEqual(keyOf(after, "TST_path"), keyOf(before, "TST_path"));
		assert.strictEqual(keyOf(after, "TST_sprite"), keyOf(before, "TST_sprite"));
	});
});
