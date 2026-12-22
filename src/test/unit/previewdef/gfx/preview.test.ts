import * as assert from "assert";
import { mock } from "node:test";
import { GfxPreview } from "../../../../previewdef/gfx";
import * as fileloader from "../../../../util/fileloader";
import * as imagecache from "../../../../util/image/imagecache";
import { Image } from "../../../../util/image/sprite";
import { settle } from "../../async";
import { handOver } from "../../host";

// The host side of the GFX preview: what it decodes, what it sends and when it posts an update.
describe("previewdef/gfx GfxPreview pictures", () => {
	const uri = { fsPath: "/ws/interface/test.gfx", toString: () => "file:///ws/interface/test.gfx" } as any;
	const posts: any[] = [];
	let decoded: string[];
	// Texture -> the modified time its token carries. A texture left out does not exist.
	let files: Record<string, number>;
	// Textures whose load, or whose time, fails. The mocks are made once a test: restoreAll leaves a
	// method mocked twice in place for the files that follow.
	let unloadable: string[];
	let unreadable: boolean;
	let receive: (message: unknown) => void;

	beforeEach(() => {
		posts.length = 0;
		decoded = [];
		files = { "a.dds": 1, "b.dds": 1 };
		unloadable = [];
		unreadable = false;
		handOver({
			EventEmitter: class { event = () => ({ dispose: () => undefined }); fire() {} dispose() {} } as any,
			Disposable: { from: () => ({ dispose: () => undefined }) } as any,
			workspace: { getConfiguration: (() => ({})) as any },
		});
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) =>
			path in files ? ({ toString: () => `file:///mod/${path}` }) as any : undefined);
		mock.method(fileloader, "expiryToken", async (path: any) => {
			if (unreadable) {
				throw new Error("gone");
			}
			return path ? `${path}@${files[String(path).slice("file:///mod/".length)]}` : "";
		});
		mock.method(imagecache, "getImageByPath", async (path: string) => {
			if (unloadable.includes(path)) {
				throw new Error("broken");
			}
			decoded.push(path);
			return path in files ? new Image(Buffer.from([files[path]!]), 4, 4, `file:///mod/${path}` as any) : undefined;
		});
	});

	afterEach(() => mock.restoreAll());

	function open(): GfxPreview {
		const listeners: ((message: unknown) => void)[] = [];
		const webview = {
			html: "",
			cspSource: "",
			asWebviewUri: (u: unknown) => u,
			postMessage: async (message: unknown) => {
				posts.push(message);
				return true;
			},
			onDidReceiveMessage: (listener: (message: unknown) => void) => {
				listeners.push(listener);
				return { dispose: () => undefined };
			},
		};
		receive = (message) => listeners.forEach((listener) => listener(message));
		const panel = {
			webview,
			visible: true,
			onDidChangeViewState: () => ({ dispose: () => undefined }),
			onDidDispose: () => ({ dispose: () => undefined }),
		};
		return new GfxPreview(uri, panel as any);
	}

	const document = (extra = "") => ({
		uri,
		getText: () => `spriteTypes = {
	spriteType = { name = "GFX_a" texturefile = "a.dds" }
	spriteType = { name = "GFX_b" texturefile = "b.dds" }
	${extra}
}`,
	}) as any;

	async function request(id: string, textures: unknown[]) {
		receive({ command: "requestPictures", id, textures });
		await settle();
		return posts[posts.length - 1];
	}

	it("decodes nothing until the page asks, then only what it asks for", async () => {
		const preview = open();
		await preview.onDocumentChange(document());
		assert.deepStrictEqual(decoded, []);

		const answer = await request("1", [{ texture: "a.dds" }, { texture: "gone.dds" }, 7]);
		assert.deepStrictEqual(decoded, ["a.dds", "gone.dds"]);
		assert.strictEqual(answer.id, "1");
		assert.strictEqual(answer.pictures[0].picture.uri, "data:image/png;base64,AQ==");
		assert.deepStrictEqual(answer.pictures[1], { texture: "gone.dds", token: "", picture: null });
	});

	it("answers for at most sixteen textures a request", async () => {
		open();
		const answer = await request("1", Array.from({ length: 40 }, (_, i) => ({ texture: `${i}.dds` })));
		assert.strictEqual(answer.pictures.length, 16);
	});

	it("does not decode or resend a picture the page still holds after an edit", async () => {
		const preview = open();
		await preview.onDocumentChange(document());
		const { token } = (await request("1", [{ texture: "a.dds" }])).pictures[0];
		decoded = [];

		await preview.onDocumentChange(document('spriteType = { name = "GFX_c" texturefile = "a.dds" }'));
		assert.strictEqual(posts[posts.length - 1].type, "updateBody");
		const answer = await request("2", [{ texture: "a.dds", have: token }]);
		assert.deepStrictEqual(answer.pictures, [{ texture: "a.dds", token }]);
		assert.deepStrictEqual(decoded, []);
	});

	it("posts an update for an unchanged document when a picture on screen changed on disk", async () => {
		const preview = open();
		await preview.onDocumentChange(document());
		const { token } = (await request("1", [{ texture: "a.dds" }])).pictures[0];

		posts.length = 0;
		files["b.dds"] = 2;
		await preview.onDocumentChange(document());
		assert.strictEqual(posts.length, 0, "nobody holds b.dds");

		files["a.dds"] = 2;
		await preview.onDocumentChange(document());
		assert.deepStrictEqual(posts.map((p) => p.type), ["updateBody"]);
		const answer = await request("2", [{ texture: "a.dds", have: token }]);
		assert.strictEqual(answer.pictures[0].picture.uri, "data:image/png;base64,Ag==");

		posts.length = 0;
		await preview.onDocumentChange(document());
		assert.deepStrictEqual(posts, []);
	});

	it("decodes nothing for a request it cannot answer", async () => {
		open();
		receive({ command: "requestPictures", textures: [{ texture: "a.dds" }] });
		receive({ command: "requestPictures", id: "1", textures: "a.dds" });
		await settle();
		assert.deepStrictEqual(decoded, []);
		assert.strictEqual(posts.length, 0);
	});

	it("follows the .dds that stands in for a missing .png or .tga", async () => {
		const preview = open();
		await preview.onDocumentChange(document());
		const answer = await request("1", [{ texture: "a.png" }, { texture: "b.tga" }]);
		assert.deepStrictEqual(answer.pictures.map((p: any) => p.token), ["file:///mod/a.dds@1", "file:///mod/b.dds@1"]);

		posts.length = 0;
		files["a.dds"] = 2;
		await preview.onDocumentChange(document());
		assert.deepStrictEqual(posts.map((p) => p.type), ["updateBody"]);
	});

	it("answers the rest of a request when one texture throws", async () => {
		unloadable = ["a.dds"];
		open();
		const answer = await request("1", [{ texture: "a.dds" }, { texture: "b.dds" }]);
		assert.strictEqual(answer.pictures[0].picture, null);
		assert.strictEqual(answer.pictures[1].picture.uri, "data:image/png;base64,AQ==");
	});

	it("still answers for a file deleted before its time could be read", async () => {
		unreadable = true;
		open();
		const answer = await request("1", [{ texture: "a.dds" }]);
		assert.strictEqual(answer.pictures[0].token, "");
		assert.ok(answer.pictures[0].picture);
	});

	it("sends nothing to a panel closed while it decoded", async () => {
		const preview = open();
		receive({ command: "requestPictures", id: "1", textures: [{ texture: "a.dds" }] });
		preview.dispose();
		await settle();
		assert.deepStrictEqual(posts, []);
	});
});
