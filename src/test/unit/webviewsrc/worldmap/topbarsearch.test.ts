import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { BehaviorSubject } from "rxjs";
import { renderWorldMapIcons } from "../../../../previewdef/worldmap/toolbar";
import { closePage, openPage } from "../page";

const view = path.resolve(__dirname, "../../../../../../src/previewdef/worldmap/worldmapview.html");

describe("worldmap/topbar search", () => {
	afterEach(() => closePage());

	async function open(viewMode: string) {
		const body = renderWorldMapIcons(fs.readFileSync(view, "utf8"), (_key, text) => text);
		const loading$ = new BehaviorSubject(false);
		const centered: unknown[] = [];
		const byId = (kind: string) => (id: number) => (id === 5 ? { boundingBox: `${kind} 5` } : undefined);
		const worldMap = {
			warnings: [],
			getProvinceById: byId("province"),
			getStateById: byId("state"),
			getStrategicRegionById: byId("strategic region"),
			getSupplyAreaById: byId("supply area"),
		};
		const loader = { worldMap, worldMap$: new BehaviorSubject(worldMap), loading$ };
		const { document: page } = await openPage(body, {}, () => {
			const { TopBar } = require("../../../../../webviewsrc/worldmap/topbar") as typeof import("../../../../../webviewsrc/worldmap/topbar");
			const viewPoint = { centerZone: (zone: unknown) => centered.push(zone) };
			new TopBar(document.createElement("canvas"), viewPoint as never, loader as never, { viewMode });
		});
		const box = page.querySelector<HTMLInputElement>("#searchbox")!;
		const bubbles: string[] = [];
		box.reportValidity = () => {
			bubbles.push(box.validationMessage);
			return box.validity.valid;
		};
		const search = (text: string) => {
			box.value = text;
			page.querySelector<HTMLButtonElement>("#search")!.click();
		};
		return { box, bubbles, centered, loading$, search };
	}

	for (const [viewMode, zone] of [["province", "province 5"], ["state", "state 5"], ["strategicregion", "strategic region 5"], ["supplyarea", "supply area 5"]] as const) {
		it(`says so when no ${zone.slice(0, -2)} has the ID, and nothing once one has`, async () => {
			const { box, bubbles, centered, search } = await open(viewMode);

			search("99999");
			assert.deepStrictEqual(bubbles, ["ID 99999 does not exist."]);
			assert.deepStrictEqual(centered, []);

			search("5");
			assert.strictEqual(bubbles.length, 1);
			assert.strictEqual(box.validationMessage, "");
			assert.deepStrictEqual(centered, [zone]);
		});
	}

	it("answers a search for something that is no number too", async () => {
		const { bubbles, search } = await open("province");

		search(" Kyiv ");

		assert.deepStrictEqual(bubbles, ["ID Kyiv does not exist."]);
	});

	it("does not jump to an ID that only matches the beginning of the search", async () => {
		const { bubbles, centered, search } = await open("province");
		search("5x");
		search("5.9");
		assert.deepStrictEqual(bubbles, ["ID 5x does not exist.", "ID 5.9 does not exist."]);
		assert.deepStrictEqual(centered, []);
	});

	it("takes the message back with the text", async () => {
		const { box, bubbles, search } = await open("province");
		search("99999");

		search("  ");

		assert.strictEqual(bubbles.length, 1);
		assert.strictEqual(box.validationMessage, "");
	});

	it("does not call an ID missing before the map has loaded", async () => {
		const { box, bubbles, centered, loading$, search } = await open("province");
		loading$.next(true);

		search("99999");
		assert.deepStrictEqual(bubbles, []);
		assert.strictEqual(box.validationMessage, "");

		search("5");
		assert.deepStrictEqual(centered, ["province 5"]);
	});
});
