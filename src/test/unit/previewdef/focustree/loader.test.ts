import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as guiwindowindex from "../../../../util/guiwindowindex";
import * as inlay from "../../../../previewdef/focustree/inlay";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import { CancellationLike, CancelledError, throwIfCancelled, UserError } from "../../../../util/common";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { LoaderSession } from "../../../../util/loader/loader";
import { GuiFileLoader } from "../../../../previewdef/gui/loader";
import { FocusTreeLoader } from "../../../../previewdef/focustree/loader";
import { nationalFocusViewGuiFile } from "../../../../previewdef/focustree/layout";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { handOver } from "../../host";

const file = "common/national_focus/test.txt";
const inlayTree = `focus_tree = {
	id = test_tree
	inlay_window = { id = test_inlay position = { x = 0 y = 0 } }
	focus = { id = test_focus x = 0 y = 0 }
}`;

describe("previewdef/focustree/loader shared load", () => {
	let failOverlay: boolean;
	let overlays: number;

	beforeEach(() => {
		failOverlay = false;
		overlays = 0;
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		mock.method(gfxindex, "getGfxContainerFiles", async () => []);
		mock.method(titlebar, "getFocusOverlayGfxFiles", async () => {
			overlays++;
			if (failOverlay) {
				throw new Error("overlay failed");
			}
			return [];
		});
		mock.method(inlay, "loadFocusInlayWindows", async () => ({ inlays: [], warnings: [] }));
		mock.method(inlay, "resolveInlayGuiWindows", async () => ({ guiFiles: [], gfxFiles: [], warnings: [] }));
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
	});

	it("retries a layout change if loading overlays failed before returning the new tree", async () => {
		let focusTreeLayout: "standard" | "gui" = "standard";
		handOver({ workspace: { getConfiguration: () => ({ focusTreeLayout }) } });
		refreshFeatureFlags();
		mock.method(GuiFileLoader.prototype, "load", async () => ({ result: { guiFiles: [] }, dependencies: [] }));
		mock.method(inlay, "resolveInlayGfxFiles", async () => ({ resolvedFiles: [] }));
		const loader = new FocusTreeLoader(file, async () => inlayTree);
		await loader.load(new LoaderSession(false));

		focusTreeLayout = "gui";
		refreshFeatureFlags();
		failOverlay = true;
		await assert.rejects(loader.load(new LoaderSession(false)), /overlay failed/);

		failOverlay = false;
		await loader.load(new LoaderSession(false));
		assert.strictEqual(overlays, 3);
	});

	// The styles file is one of the tree's dependencies, so an edit to it arrives as dependencyChanged.
	it("falls back to the gui's name bar once the styles file stops naming a default", async () => {
		let styled: string | null = "GFX_styled";
		mock.method(titlebar, "loadDefaultTitlebarSprite", async () => styled);
		mock.method(guiwindowindex, "listGuiGfxFiles", async () => []);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		const gui = convertNodeToJson<GuiFile>(parseHoi4File(`guiTypes = { containerWindowType = {
			name = "national_focus_item" buttonType = { name = "bg" quadTextureSprite = "GFX_gui_bg" }
		} }`), guiFileSchema);
		mock.method(GuiFileLoader.prototype, "load", async () => ({ result: { guiFiles: [{ file: nationalFocusViewGuiFile, data: gui }] }, dependencies: [] }));
		const loader = new FocusTreeLoader(file, async () => "focus_tree = { id = t focus = { id = f x = 0 y = 0 } }");

		const before = await loader.load(new LoaderSession(false));
		assert.strictEqual(before.result.defaultTitlebarSprite, "GFX_styled");
		assert.ok(!before.dependencies.includes(nationalFocusViewGuiFile));

		styled = null;
		const after = await loader.load(new LoaderSession(true));
		assert.strictEqual(after.result.defaultTitlebarSprite, "GFX_gui_bg");
		assert.ok(after.dependencies.includes(nationalFocusViewGuiFile));
		// The icon pass loads without dependencyChanged and must see the same answer.
		assert.strictEqual((await loader.load(new LoaderSession(false))).result.defaultTitlebarSprite, "GFX_gui_bg");
	});

	// A session joins the load another session started and shares its outcome. Whatever the loader
	// hands the inlay sprite scan to stop on, one session giving up must not fail the other.
	it("lets a live session that joined a cancelled session's load still complete", async () => {
		let cancelled = false;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		mock.method(inlay, "resolveInlayGfxFiles", async (_inlays: unknown, token?: CancellationLike) => {
			await gate;
			throwIfCancelled(token);
			return { resolvedFiles: [] };
		});
		const loader = new FocusTreeLoader(file, async () => inlayTree);

		const superseded = loader.load(new LoaderSession(true, () => cancelled));
		const live = loader.load(new LoaderSession(true));
		cancelled = true;
		release();

		await Promise.allSettled([superseded]);
		assert.strictEqual((await live).result.focusTrees.length, 1);
	});

	// A CancelledError is what buildFocusTreePayload passes on as a cancelled build, not a broken tree.
	it("hands its session to the inlay sprite scan, so a cancelled load stops there", async () => {
		mock.method(inlay, "resolveInlayGfxFiles", async (_inlays: unknown, token?: CancellationLike) => {
			throwIfCancelled(token);
			return { resolvedFiles: [] };
		});
		const loader = new FocusTreeLoader(file, async () => inlayTree);

		await assert.rejects(loader.load(new LoaderSession(true, () => true)), CancelledError);
	});

	// A focus file that fails to load is skipped, but one that stopped because the load was
	// cancelled must not leave a finished tree without that file's focuses.
	it("rejects a cancelled load when a focus file it depends on stopped at its inlay scan", async () => {
		handOver({
			workspace: { getConfiguration: () => ({}) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) },
		});
		mock.method(guiwindowindex, "listGuiGfxFiles", async () => []);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from(inlayTree)]);
		mock.method(inlay, "resolveInlayGfxFiles", async (_inlays: unknown, token?: CancellationLike) => {
			throwIfCancelled(token);
			return { resolvedFiles: [] };
		});
		const loader = new FocusTreeLoader(file, async () => `#!focus:common/national_focus/shared.txt
focus_tree = {
	id = main_tree
	focus = { id = main_focus x = 0 y = 0 }
}`);

		await assert.rejects(loader.load(new LoaderSession(true, () => true)), (e: unknown) =>
			e instanceof UserError && /cancelled/.test(e.message));
	});

	// Issue #1038: the base game's warlord tree went without its Liangguang Incident branch this way.
	it("merges a joint branch whose file ends with a closing brace too many", async () => {
		handOver({
			workspace: { getConfiguration: () => ({ useConditionInFocus: true }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) },
		});
		refreshFeatureFlags();
		mock.method(titlebar, "loadDefaultTitlebarSprite", async () => undefined);
		mock.method(guiwindowindex, "listGuiGfxFiles", async () => []);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from("joint_focus = { id = joint_root x = 0 y = 0 }\n\n}")]);
		const loader = new FocusTreeLoader(file, async () => `#!focus:common/national_focus/joint.txt
focus_tree = {
	id = main_tree
	shared_focus = joint_root
	focus = { id = main_focus x = 2 y = 0 }
}`);

		const { result } = await loader.load(new LoaderSession(false));
		assert.deepStrictEqual(result.focusTrees.map((tree) => Object.keys(tree.focuses)), [["main_focus", "joint_root"]]);
	});
});
