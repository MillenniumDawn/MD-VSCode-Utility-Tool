import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { PNG } from "pngjs";
import { UserError } from "../../../../util/common";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import { getImageByPath, getSpriteByGfxName } from "../../../../util/image/imagecache";
import * as decoder from "../../../../util/image/imagedecoder";

// Past the cache's grace period, so the next lookup checks whether the entry is stale.
const pastGrace = () => new Promise(resolve => setTimeout(resolve, 250));

function png(width: number): Buffer {
	const image = new PNG({ width, height: 1 });
	image.data.fill(255);
	return PNG.sync.write(image);
}

describe("util/image/imagecache", () => {
	// A file's content and a version that moves whenever it is written, the way an mtime would.
	let files: Map<string, { content: Buffer; version: number }>;

	function write(path: string, width: number): void {
		files.set(path, { content: png(width), version: (files.get(path)?.version ?? 0) + 1 });
	}

	function writeGfx(path: string, sprite: string, texture: string): void {
		const content = Buffer.from(`spriteTypes = { spriteType = { name = ${sprite} texturefile = "${texture}" } }`);
		files.set(path, { content, version: (files.get(path)?.version ?? 0) + 1 });
	}

	beforeEach(() => {
		files = new Map();
		decoder._resetImageWorkerPathForTest();
		mock.method(fileloader, "readFileFromModOrHOI4", async (path: string) => {
			const file = files.get(path);
			if (!file) {
				throw new UserError("Can't find file " + path);
			}
			return [file.content, { path } as vscode.Uri];
		});
		mock.method(fileloader, "hoiFileExpiryToken", async (path: string) => String(files.get(path)?.version ?? ""));
		mock.method(gfxindex, "getGfxContainerFile", async () => "interface/test.gfx");
		mock.method(fileloader, "expiryToken", async (uri: vscode.Uri | undefined) => String(uri && files.get(uri.path)?.version));
	});

	afterEach(() => mock.restoreAll());

	it("shows a changed .dds that stands in for a missing .tga", async () => {
		write("gfx/standin.dds", 1);
		assert.strictEqual((await getImageByPath("gfx/standin.tga"))?.width, 1);

		write("gfx/standin.dds", 2);
		await pastGrace();
		assert.strictEqual((await getImageByPath("gfx/standin.tga"))?.width, 2);
	});

	it("replaces the stand-in .dds with a .tga added later", async () => {
		write("gfx/added.dds", 1);
		assert.strictEqual((await getImageByPath("gfx/added.png"))?.width, 1);

		write("gfx/added.png", 3);
		await pastGrace();
		assert.strictEqual((await getImageByPath("gfx/added.png"))?.width, 3);
	});

	it("refreshes a sprite whose stand-in .dds changes, and again when its .png is added", async () => {
		writeGfx("interface/test.gfx", "GFX_standin", "gfx/sprite.png");
		write("gfx/sprite.dds", 1);
		const width = async () => (await getSpriteByGfxName("GFX_standin", "interface/test.gfx"))?.image.width;
		assert.strictEqual(await width(), 1);

		// Each edit waits out the grace period first, so the cache has finished taking its token.
		await pastGrace();
		write("gfx/sprite.dds", 2);
		await pastGrace();
		assert.strictEqual(await width(), 2);

		await pastGrace();
		write("gfx/sprite.png", 3);
		await pastGrace();
		assert.strictEqual(await width(), 3);
	});
});
