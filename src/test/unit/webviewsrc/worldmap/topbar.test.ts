import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { BehaviorSubject } from "rxjs";
import { renderWorldMapIcons } from "../../../../previewdef/worldmap/toolbar";
import { TOOLBAR_HEIGHT } from "../../../../previewdef/toolbarparts";
import { closePage, openPage } from "../page";

const root = path.resolve(__dirname, "../../../../../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

describe("worldmap/topbar", () => {
	afterEach(() => closePage());

	async function open(viewMode: string) {
		const body = renderWorldMapIcons(read("src/previewdef/worldmap/worldmapview.html"), (_key, text) => text);
		let height: number | undefined;
		const { document: page } = await openPage(
			`<style>${read("resource/common.css")}</style><style>${read("src/previewdef/worldmap/worldmapview.css")}</style>${body}`,
			{},
			() => {
				const topbar = require("../../../../../webviewsrc/worldmap/topbar") as typeof import("../../../../../webviewsrc/worldmap/topbar");
				height = topbar.topBarHeight;
				const worldMap = { warnings: [], provincesCount: 11, statesCount: 6 };
				const loader = { worldMap, worldMap$: new BehaviorSubject(worldMap), loading$: new BehaviorSubject(false) };
				new topbar.TopBar(document.createElement("canvas"), {} as never, loader as never, { viewMode });
			},
		);
		const style = (selector: string) => page.defaultView!.getComputedStyle(page.querySelector(selector)!);
		return { height, style };
	}

	it("has the height of the other toolbars, which leaves room for a scrollbar below the boxes", async () => {
		const { height, style } = await open("province");

		assert.strictEqual(height, TOOLBAR_HEIGHT);
		assert.strictEqual(style(".toolbar-outer").height, `${TOOLBAR_HEIGHT}px`);
		assert.strictEqual(style("#warnings-container").paddingTop, `${TOOLBAR_HEIGHT}px`);
	});

	it("lets every box give up width, the view mode and the color set last", async () => {
		const { style } = await open("province");
		const group = (id: string) => style(`.group:has(#${id})`);

		for (const [id, shrink] of [["viewmode", "1"], ["colorset", "1"], ["display", "10"], ["searchbox", "10"], ["warningfilter", "10"]] as const) {
			assert.strictEqual(group(id).flexShrink, shrink, id);
			assert.match(group(id).gridTemplateColumns, /minmax\(80px, max-content\)/, id);
			assert.strictEqual(style(`#${id}`).minWidth, "0px", id);
			assert.strictEqual(style(`#${id}`).width, "100%", id);
		}
		assert.strictEqual(style(".toolbar-actions").flexShrink, "0");
	});

	it("shows the search box or the warning filter, whichever the view mode has", async () => {
		const shown = async (viewMode: string) => {
			const { style } = await open(viewMode);
			const displays = ["searchbox", "warningfilter"].map((id) => style(`.group:has(#${id})`).display);
			closePage();
			return displays;
		};

		assert.deepStrictEqual(await shown("province"), ["grid", "none"]);
		assert.deepStrictEqual(await shown("warnings"), ["none", "grid"]);
	});
});
