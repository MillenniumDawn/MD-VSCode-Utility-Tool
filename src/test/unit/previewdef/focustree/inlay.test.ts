import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../util/fileloader";
import * as guiwindowindex from "../../../../util/guiwindowindex";
import * as imagecache from "../../../../util/image/imagecache";
import { resolveInlayGfxFiles } from "../../../../previewdef/focustree/inlay";
import type { FocusTreeInlay } from "../../../../previewdef/focustree/schema";
import { CancelledError } from "../../../../util/common";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { handOver } from "../../host";

const file = "common/focus_inlay_windows/a.txt";

function inlayWithSprite(gfxName: string): FocusTreeInlay {
	return {
		id: "inlay_a",
		file,
		token: undefined,
		internal: false,
		visible: true,
		position: { x: 0, y: 0 },
		scriptedImages: [{
			id: "slot",
			file,
			token: undefined,
			gfxOptions: [{ gfxName, condition: true, file, token: undefined }],
		}],
		scriptedButtons: [],
		conditionExprs: [],
	};
}

describe("previewdef/focustree/inlay resolveInlayGfxFiles cancellation", () => {
	let scanned: string[];

	beforeEach(() => {
		scanned = [];
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		mock.method(guiwindowindex, "listGfxFilesFromConfiguredRoots", async () => []);
		mock.method(guiwindowindex, "listGuiGfxFiles", async () => ["interface/a.gfx", "interface/b.gfx"]);
		mock.method(fileloader, "getDescriptorInlayWindowGfxRoots", async () => []);
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
	});

	it("reads no .gfx file once its token is cancelled", async () => {
		mock.method(imagecache, "getGfxSpriteMap", async (gfxFile: string) => {
			scanned.push(gfxFile);
			return {};
		});

		const resolution = resolveInlayGfxFiles([inlayWithSprite("GFX_sprite")], { isCancellationRequested: true });

		await assert.rejects(resolution, CancelledError);
		assert.deepStrictEqual(scanned, []);
	});

	it("leaves the sprite unplaced when the token is cancelled while the files load", async () => {
		const token = { isCancellationRequested: false };
		mock.method(imagecache, "getGfxSpriteMap", async (gfxFile: string) => {
			scanned.push(gfxFile);
			token.isCancellationRequested = true;
			return { GFX_sprite: {} };
		});
		const target = inlayWithSprite("GFX_sprite");

		await assert.rejects(resolveInlayGfxFiles([target], token), CancelledError);
		assert.strictEqual(target.scriptedImages[0]!.gfxOptions[0]!.gfxFile, undefined);
	});

	it("places the sprite when no token is given", async () => {
		mock.method(imagecache, "getGfxSpriteMap", async (gfxFile: string) =>
			gfxFile === "interface/b.gfx" ? { GFX_sprite: {} } : {},
		);
		const target = inlayWithSprite("GFX_sprite");

		const resolution = await resolveInlayGfxFiles([target]);

		assert.deepStrictEqual(resolution.resolvedFiles, ["interface/b.gfx"]);
	});
});
