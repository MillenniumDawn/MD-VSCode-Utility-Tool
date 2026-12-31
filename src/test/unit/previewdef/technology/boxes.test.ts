import * as assert from "assert";
import { mock } from "node:test";
import { JSDOM } from "jsdom";
import type * as vscode from "vscode";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { renderTechnologyFile } from "../../../../previewdef/technology/contentbuilder";
import { TechnologyTreeLoader } from "../../../../previewdef/technology/loader";
import { getTechnologyTrees } from "../../../../previewdef/technology/schema";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as imagecache from "../../../../util/image/imagecache";
import { parse } from "../../hoi";
import { handOver } from "../../host";

const slot = (index: number) => `containerWindowType = { name = sub_technology_slot_${index} }`;
const item = (name: string) => `containerWindowType = { name = ${name}
	background = { name = bg spriteType = GFX_technology_unavailable_item_bg } ${slot(0)} ${slot(1)} ${slot(2)}
}`;
const regularItem = item("techtree_alpha_item");
const smallItem = item("techtree_alpha_small_item");

describe("previewdef/technology boxes", () => {
	let sprites: string[];

	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		sprites = [];
		mock.method(imagecache, "getSpriteByGfxName", async (name: string) => {
			sprites.push(name);
			return undefined;
		});
	});

	afterEach(() => mock.restoreAll());

	async function draw(technologies: string, ...items: string[]): Promise<HTMLElement> {
		const tree = "gridboxType = { name = start_tree slotsize = { width = 100 height = 100 } }";
		const gui = `guiTypes = { containerWindowType = { name = countrytechtreeview containerWindowType = { name = alpha ${tree} } } ${items.join(" ")} }`;
		const loader = new TechnologyTreeLoader("test.txt");
		loader.load = async () => ({
			result: {
				technologyTrees: getTechnologyTrees(parse(`technologies = { ${technologies} }`)),
				guiFiles: [{ file: "0.gui", data: convertNodeToJson<GuiFile>(parse(gui), guiFileSchema) }],
				gfxFiles: [],
				equipmentArchetypes: {},
				countryTagsByFolder: {},
			},
			dependencies: [],
		});
		const page = await renderTechnologyFile(loader, {} as vscode.Uri, {} as vscode.Webview);
		assert.ok(typeof page !== "string" && page.update?.data);
		return new JSDOM(page.update.data.contentHtml as string).window.document.body;
	}

	const windowIn = (element: Element | null) => element?.querySelector("[data-window-name]")?.getAttribute("data-window-name");

	describe("force_use_small_tech_layout", () => {
		// The item a technology that unlocks equipment is drawn with, and the pictures looked up for it.
		async function box(field: string, ...items: string[]) {
			const body = await draw(`start = { enable_equipments = { gun } ${field} folder = { name = alpha } }`, ...items);
			const technology = body.querySelector("[data-tech-id=start]")!;
			return { item: windowIn(technology), small: technology.getAttribute("data-tech-small"), sprites };
		}

		it("draws a technology that unlocks equipment as the small item", async () => {
			assert.deepStrictEqual(await box("force_use_small_tech_layout = yes", regularItem, smallItem), {
				item: "techtree_alpha_small_item",
				small: "1",
				sprites: ["GFX_technology_alpha_small_available_item_bg", "GFX_technology_small_available_item_bg", "GFX_technology_alpha_available_item_bg", "GFX_technology_available_item_bg"],
			});
		});

		it("leaves the regular item to every other one", async () => {
			for (const field of ["", "force_use_small_tech_layout = no"]) {
				sprites = [];
				assert.deepStrictEqual(await box(field, regularItem, smallItem), {
					item: "techtree_alpha_item",
					small: "0",
					sprites: ["GFX_technology_alpha_available_item_bg", "GFX_technology_available_item_bg"],
				});
			}
		});

		it("looks for the small picture of a special project first", async () => {
			const start = "start = { path = { leads_to_tech = sp_next } folder = { name = alpha } }";
			await draw(`${start} sp_next = { categories = { CAT_sp_any } folder = { name = alpha } }`, regularItem, smallItem);

			assert.deepStrictEqual(sprites.filter((name) => name.includes("special_project")), [
				"GFX_technology_alpha_special_project_small_available_item_bg",
				"GFX_technology_alpha_special_project_available_item_bg",
			]);
		});

		it("uses the regular item in a folder without a small one", async () => {
			assert.strictEqual((await box("force_use_small_tech_layout = yes", regularItem)).item, "techtree_alpha_item");
		});
	});

	describe("sub_tech_index", () => {
		// The slots that are drawn, and what is in them. An index of undefined leaves the field out.
		async function slots(...indexes: (number | undefined)[]): Promise<Record<string, string | null | undefined>> {
			const names = indexes.map((_, i) => `sub_${i}`);
			const subs = indexes.map((index, i) => `sub_${i} = { ${index === undefined ? "" : `sub_tech_index = ${index}`} }`);
			const body = await draw(`start = { folder = { name = alpha } sub_technologies = { ${names.join(" ")} } } ${subs.join(" ")}`, regularItem);
			return Object.fromEntries([...body.querySelectorAll("[data-window-name^=sub_technology_slot_]")].map((slotWindow) =>
				[slotWindow.getAttribute("data-window-name")!.slice(-1), slotWindow.closest("[data-subtech-id]")?.getAttribute("data-subtech-id")]));
		}

		it("picks the slot, also when that leaves another one empty", async () => {
			assert.deepStrictEqual(await slots(1, 0), { 0: "sub_1", 1: "sub_0" });
			assert.deepStrictEqual(await slots(0, 2), { 0: "sub_0", 2: "sub_1" });
		});

		it("goes by the place in sub_technologies where it is missing", async () => {
			assert.deepStrictEqual(await slots(undefined, undefined, undefined), { 0: "sub_0", 1: "sub_1", 2: "sub_2" });
			assert.deepStrictEqual(await slots(2, undefined), { 1: "sub_1", 2: "sub_0" });
		});

		it("still shows every one when two ask for the same slot", async () => {
			assert.deepStrictEqual(await slots(1, undefined, undefined), { 0: "sub_1", 1: "sub_0", 2: "sub_2" });
			assert.deepStrictEqual(await slots(0, 0), { 0: "sub_0", 1: "sub_1" });
		});

		it("falls back to list order for invalid slots and reuses gaps after a collision", async () => {
			assert.deepStrictEqual(await slots(-1, 1.5), { 0: "sub_0", 1: "sub_1" });
			assert.deepStrictEqual(await slots(0, 0, 0), { 0: "sub_0", 1: "sub_1", 2: "sub_2" });
			assert.deepStrictEqual(await slots(10000, 10000), { 0: "sub_1" });
		});

		it("draws no slot in a technology without sub-technologies", async () => {
			assert.deepStrictEqual(await slots(), {});
		});
	});
});
