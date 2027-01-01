import * as assert from "assert";
import { JSDOM } from "jsdom";
import { mock } from "node:test";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { buildFocusTreePayload } from "../../../../previewdef/focustree/contentbuilder";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as imagecache from "../../../../util/image/imagecache";
import { Image, Sprite } from "../../../../util/image/sprite";
import { parse } from "../../hoi";
import { handOver } from "../../host";

const file = "common/national_focus/test.txt";
const art = new Sprite("GFX_border", { uri: "cache://border", width: 190, height: 72 } as Image, 1);

/** One shortcut button with its name box at this height, or drawn with no gui file. */
async function button(nameBox: { y: number; maxHeight: number } | undefined) {
	const gui = convertNodeToJson<GuiFile>(parse(`guiTypes = {
		containerWindowType = {
			name = "focus_tree_shortcut_item"
			size = { width = 190 height = 72 }
			buttonType = { name = "shortcut_button" spriteType = "GFX_border" }
			instantTextboxType = { name = "name" position = { x = 63 y = ${nameBox?.y} } font = "hoi_20b" maxWidth = 112 maxHeight = ${nameBox?.maxHeight} }
		}
	}`), guiFileSchema);
	const focus = { id: "focus_a", x: 0, y: 0, icon: [], text: undefined, textIcon: undefined, overlay: undefined, token: { start: 0, end: 10 }, file };
	const tree = {
		id: "test_tree", focuses: { focus_a: focus }, inlayWindows: [], inlayWindowRefs: [], warnings: [], allowBranchOptions: [],
		shortcuts: [{ name: "Politics", target: "focus_a" }],
	};
	const shortcutGui = nameBox && { item: gui.guitypes[0]!.containerwindowtype[0]! };
	const loader = { file, load: async () => ({ result: { focusTrees: [tree], gfxFiles: [], overlayGfxFiles: [], shortcutGui } }) };
	const payload = await buildFocusTreePayload(loader as never, undefined, { resolveIcons: false });
	assert.ok(payload);
	const css = payload.styleTable.toRawCss();
	const element = new JSDOM(payload.renderedShortcuts[0]![0]!).window.document.querySelector<HTMLElement>("[data-shortcut-index]")!;
	/** The declarations of the classes of the element that carries this style name. */
	const style = (name: string) => Object.fromEntries([...element.querySelector(`[class*="st-${name}"]`)!.classList]
		.flatMap(cls => (new RegExp(`\\.${cls} \\{([^}]*)\\}`).exec(css)?.[1] ?? "").split(";"))
		.flatMap(line => line.includes(":") ? [[line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]] : []));
	return { element, style };
}

describe("previewdef/focustree shortcut buttons", () => {
	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({}));
	});

	afterEach(() => {
		mock.restoreAll();
	});

	for (const { name, nameBox, top, height } of [
		{ name: "the game's box", nameBox: { y: 6, maxHeight: 60 }, top: "0px", height: "72px" },
		{ name: "the box used without a gui file", nameBox: undefined, top: "0px", height: "72px" },
		{ name: "a box close to the lower edge", nameBox: { y: 20, maxHeight: 50 }, top: "18px", height: "54px" },
		{ name: "a box that already reaches over the edge", nameBox: { y: 20, maxHeight: 60 }, top: "20px", height: "60px" },
	]) {
		it(`gives a long name the free height of the button, still centred where it was: ${name}`, async () => {
			mock.method(imagecache, "getSpriteByGfxName", async () => art);
			const box = (await button(nameBox)).style("shortcut-name");

			assert.deepStrictEqual([box["top"], box["height"], box["align-items"]], [top, height, "center"]);
		});
	}

	it("fits four lines into the height the game declares", async () => {
		mock.method(imagecache, "getSpriteByGfxName", async () => art);
		const box = (await button({ y: 6, maxHeight: 60 })).style("shortcut-name");

		assert.strictEqual(box["font-size"], "14px");
		assert.ok(4 * 14 * Number(box["line-height"]) <= 60, box["line-height"]);
	});

	for (const nameBox of [{ y: 6, maxHeight: 60 }, undefined]) {
		it(`draws a plain box behind a name without button art (${nameBox ? "picture missing" : "no gui file"})`, async () => {
			mock.method(imagecache, "getSpriteByGfxName", async () => undefined);
			const { element, style } = await button(nameBox);

			assert.match(element.firstElementChild!.className, /st-shortcut-item-plain/);
			const box = style("shortcut-item-plain");
			assert.deepStrictEqual([box["position"], box["inset"]], ["absolute", "0"]);
			assert.match(box["background"]!, /^var\(--vscode-editorWidget-background/);
		});
	}

	it("draws no plain box over or under the button art", async () => {
		mock.method(imagecache, "getSpriteByGfxName", async () => art);
		const { element } = await button({ y: 6, maxHeight: 60 });

		assert.strictEqual(element.querySelector('[class*="shortcut-item-plain"]'), null);
	});
});
