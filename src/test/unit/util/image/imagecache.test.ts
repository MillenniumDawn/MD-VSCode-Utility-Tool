import * as assert from "assert";
import { mock, type Mock } from "node:test";
import type * as vscode from "vscode";
import { PNG } from "pngjs";
import { UserError } from "../../../../util/common";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as hoiparser from "../../../../hoiformat/hoiparser";
import { _clearImageCachesForTest, getImageByPath, getSpriteByGfxName, getSpriteSources, getTextureSource } from "../../../../util/image/imagecache";
import * as decoder from "../../../../util/image/imagedecoder";
import { handOver } from "../../host";
import * as imagecache from "../../../../util/image/imagecache";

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

	function writeGfx(path: string, sprite: string, texture: string, frames = 1): void {
		const content = Buffer.from(`spriteTypes = { spriteType = { name = ${sprite} texturefile = "${texture}" noOfFrames = ${frames} } }`);
		files.set(path, { content, version: (files.get(path)?.version ?? 0) + 1 });
	}

	beforeEach(() => {
		files = new Map();
		_clearImageCachesForTest();
		decoder._resetImageWorkerPathForTest();
		mock.method(fileloader, "readFileFromModOrHOI4", async (path: string) => {
			const file = files.get(path);
			if (!file) {
				throw new UserError("Can't find file " + path);
			}
			return [file.content, { path, toString: () => path } as vscode.Uri];
		});
		mock.method(fileloader, "hoiFileExpiryToken", async (path: string) => String(files.get(path)?.version ?? ""));
		mock.method(gfxindex, "getGfxContainerFile", async () => "interface/test.gfx");
		mock.method(fileloader, "expiryToken", async (uri: vscode.Uri) => {
			const file = files.get(uri.path);
			if (!file) {
				throw new Error("ENOENT " + uri.path);
			}
			return String(file.version);
		});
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

	it("falls back to the .dds when the .png is deleted, and shows nothing once both are gone", async () => {
		writeGfx("interface/test.gfx", "GFX_deleted", "gfx/deleted.png");
		write("gfx/deleted.dds", 1);
		write("gfx/deleted.png", 3);
		const widths = async () => [
			(await getImageByPath("gfx/deleted.png"))?.width,
			(await getSpriteByGfxName("GFX_deleted", "interface/test.gfx"))?.image.width,
		];
		assert.deepStrictEqual(await widths(), [3, 3]);

		files.delete("gfx/deleted.png");
		await pastGrace();
		assert.deepStrictEqual(await widths(), [1, 1]);

		files.delete("gfx/deleted.dds");
		await pastGrace();
		assert.deepStrictEqual(await widths(), [undefined, undefined]);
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

	it("takes a sprite from the first listed .gfx whose texture is there, and notices an edited .gfx", async () => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		(gfxindex.getGfxContainerFile as Mock<typeof gfxindex.getGfxContainerFile>).mock.mockImplementation(async () => undefined);
		writeGfx("interface/other.gfx", "GFX_other", "gfx/other.png");
		writeGfx("interface/broken.gfx", "GFX_scanned", "gfx/missing.png");
		writeGfx("interface/good.gfx", "GFX_scanned", "gfx/good.png");
		write("gfx/good.png", 2);
		write("gfx/new.png", 5);
		const scan = async (name: string) =>
			(await getSpriteByGfxName(name, ["interface/other.gfx", "interface/broken.gfx", "interface/good.gfx"]))?.image.width;
		assert.strictEqual(await scan("GFX_scanned"), 2);
		assert.strictEqual(await scan("GFX_added"), undefined);
		assert.strictEqual(await getSpriteByGfxName("GFX_scanned", []), undefined);

		writeGfx("interface/other.gfx", "GFX_added", "gfx/new.png");
		await new Promise(resolve => setTimeout(resolve, 500));
		assert.strictEqual(await scan("GFX_added"), 5);
	});

	for (const gfxIndex of [true, false]) {
		it(`names the file each sprite draws and its version, reading none of them, GFX index ${gfxIndex ? "on" : "off"}`, async () => {
			handOver({ workspace: { getConfiguration: () => ({ gfxIndex }) } });
			refreshFeatureFlags();
			const reads = (fileloader.readFileFromModOrHOI4 as Mock<typeof fileloader.readFileFromModOrHOI4>).mock;
			mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => files.has(path) ? { path } as vscode.Uri : undefined);
			(fileloader.expiryToken as Mock<typeof fileloader.expiryToken>).mock.mockImplementation(
				async (uri) => uri ? `${uri.path}@${files.get(uri.path)?.version}` : "");
			const containers: Record<string, string> = {
				GFX_first: "interface/first.gfx", GFX_twice: "interface/second.gfx", GFX_standin: "interface/second.gfx", GFX_gone: "interface/second.gfx",
			};
			(gfxindex.getGfxContainerFile as Mock<typeof gfxindex.getGfxContainerFile>).mock.mockImplementation(
				async (name?: string) => gfxIndex && name ? containers[name] : undefined);
			files.set("interface/first.gfx", { version: 1, content: Buffer.from(`spriteTypes = {
				spriteType = { name = GFX_first texturefile = "gfx/first.png" }
				spriteType = { name = GFX_twice texturefile = "gfx/nowhere.png" }
			}`) });
			files.set("interface/second.gfx", { version: 1, content: Buffer.from(`spriteTypes = {
				spriteType = { name = GFX_first texturefile = "gfx/second.png" }
				spriteType = { name = GFX_twice texturefile = "gfx/second.png" }
				spriteType = { name = GFX_standin texturefile = "gfx/standin.tga" }
				spriteType = { name = GFX_gone texturefile = "gfx/gone.png" }
			}`) });
			for (const texture of ["gfx/first.png", "gfx/second.png", "gfx/standin.dds"]) {
				write(texture, 1);
			}
			writeGfx("custom/named.gfx", "GFX_named", "gfx/first.png");
			const sources = () => getSpriteSources(
				["GFX_first", "GFX_twice", "GFX_standin", "GFX_gone", "GFX_unknown", "GFX_named"],
				["interface/first.gfx", "interface/second.gfx", "custom/named.gfx"]);
			assert.deepStrictEqual(await sources(), ["gfx/first.png@1", "gfx/second.png@1", "gfx/standin.dds@1", "", "", "gfx/first.png@1"]);

			write("gfx/first.png", 2);
			write("gfx/gone.png", 2);
			assert.deepStrictEqual(await sources(), ["gfx/first.png@2", "gfx/second.png@1", "gfx/standin.dds@1", "gfx/gone.png@1", "", "gfx/first.png@2"]);
			assert.deepStrictEqual(reads.calls.map(call => call.arguments[0]).filter(path => !path.endsWith(".gfx")), []);
		});
	}

	it("has no source for a texture that is missing, or deleted while it is looked at", async () => {
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => path === "gfx/deleted.dds" ? { path } as vscode.Uri : undefined);
		(fileloader.expiryToken as Mock<typeof fileloader.expiryToken>).mock.mockImplementation(async (uri) => {
			if (uri) {
				throw new Error("ENOENT " + uri.path);
			}
			return "";
		});
		assert.strictEqual(await getTextureSource("gfx/missing.dds"), "");
		assert.strictEqual(await getTextureSource("gfx/deleted.dds"), "");
	});

	it("loads a sprite with its frames already cut, so the host never decodes the strip", async () => {
		handOver({
			workspace: { getConfiguration: () => ({ imageDecodeWorkers: 1 }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
		});
		decoder._setImageWorkerPathForTest(require.resolve("../../../../util/image/imageWorker"));
		writeGfx("interface/test.gfx", "GFX_strip", "gfx/strip.png", 3);
		write("gfx/strip.png", 6);
		const read = mock.method(PNG.sync, "read");
		try {
			const sprite = await getSpriteByGfxName("GFX_strip", "interface/test.gfx");
			assert.deepStrictEqual([0, 1, 2].map((index) => sprite?.frame(index)?.width), [2, 2, 2]);
			assert.strictEqual(read.mock.callCount(), 0);
		} finally {
			await decoder._terminateImageWorkerForTest();
			decoder._resetImageWorkerPathForTest();
		}
	});

	it("reads a large .gfx file on the worker, and a small one on the host", async () => {
		handOver({
			workspace: { getConfiguration: () => ({ imageDecodeWorkers: 1 }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
		});
		decoder._setImageWorkerPathForTest(require.resolve("../../../../util/image/imageWorker"));
		const comment = Buffer.from("#" + "x".repeat(300 * 1024) + "\n");
		writeGfx("interface/large.gfx", "GFX_large", "gfx/large.png");
		files.get("interface/large.gfx")!.content = Buffer.concat([comment, files.get("interface/large.gfx")!.content]);
		writeGfx("interface/small.gfx", "GFX_small", "gfx/small.png");
		write("gfx/large.png", 3);
		write("gfx/small.png", 5);
		(gfxindex.getGfxContainerFile as unknown as Mock<typeof gfxindex.getGfxContainerFile>).mock.mockImplementation(async () => undefined);
		const parse = mock.method(hoiparser, "parseHoi4File");
		try {
			const large = await getSpriteByGfxName("GFX_large", ["interface/large.gfx"]);
			assert.strictEqual(large?.image.width, 3);
			assert.strictEqual(parse.mock.callCount(), 0);
			const small = await getSpriteByGfxName("GFX_small", ["interface/small.gfx"]);
			assert.strictEqual(small?.image.width, 5);
			assert.strictEqual(parse.mock.callCount(), 1);
		} finally {
			await decoder._terminateImageWorkerForTest();
			decoder._resetImageWorkerPathForTest();
		}
	});

	describe("a sprite the gfx index does not know", () => {
		function useIndex(gfxIndex: boolean): void {
			handOver({ workspace: { getConfiguration: () => ({ gfxIndex }) as never } });
			refreshFeatureFlags();
		}

		const widthsIn = async (path: string) => [
			(await getSpriteByGfxName("GFX_unknown", [path]))?.image.width,
			(await getSpriteByGfxName("GFX_unknown", path))?.image.width,
			(await imagecache.getSpriteTextureInfo("GFX_unknown", [path]))?.width,
		];

		beforeEach(() => {
			useIndex(true);
			(gfxindex.getGfxContainerFile as Mock<typeof gfxindex.getGfxContainerFile>).mock.mockImplementation(async () => undefined);
			mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => ({ path }) as vscode.Uri);
			write("gfx/icon.png", 2);
		});

		afterEach(() => useIndex(false));

		it("is still read from a file outside interface/, which only a setting or a marker names", async () => {
			writeGfx("custom/named.gfx", "GFX_unknown", "gfx/icon.png");
			assert.deepStrictEqual(await widthsIn("custom/named.gfx"), [2, 2, 2]);
		});

		for (const path of ["interface/indexed.gfx", "Interface\\indexed.gfx"]) {
			it(`is not looked for in ${path}, which the index has read`, async () => {
				writeGfx(path, "GFX_unknown", "gfx/icon.png");
				assert.deepStrictEqual(await widthsIn(path), [undefined, undefined, undefined]);
				useIndex(false);
				assert.deepStrictEqual(await widthsIn(path), [2, 2, 2]);
			});
		}
	});
});
