import * as assert from "assert";
import { JSDOM } from "jsdom";
import type * as vscode from "vscode";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { renderTechnologyFile } from "../../../../previewdef/technology/contentbuilder";
import { TechnologyTreeLoader } from "../../../../previewdef/technology/loader";
import { getTechnologyTrees } from "../../../../previewdef/technology/schema";
import { TOOLBAR_HEIGHT } from "../../../../previewdef/toolbarparts";
import { renderedHtml } from "../../../../previewdef/updateablepreview";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { parse } from "../../hoi";
import { handOver } from "../../host";

describe("previewdef/technology toolbar", () => {
	afterEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
	});

	async function open(settings: Record<string, unknown>): Promise<Document> {
		handOver({ workspace: { getConfiguration: () => settings as never } });
		refreshFeatureFlags();
		const gui = "guiTypes = { containerWindowType = { name = countrytechtreeview containerWindowType = { name = alpha } } }";
		const loader = new TechnologyTreeLoader("test.txt");
		loader.load = async () => ({
			result: {
				technologyTrees: getTechnologyTrees(parse("technologies = { start = { folder = { name = alpha } } }")),
				guiFiles: [{ file: "0.gui", data: convertNodeToJson<GuiFile>(parse(gui), guiFileSchema) }],
				gfxFiles: [],
				equipmentArchetypes: {},
				countryTagsByFolder: {},
			},
			dependencies: [],
		});
		const page = await renderTechnologyFile(loader, {} as vscode.Uri, {} as vscode.Webview);
		assert.ok(typeof page !== "string");
		return new JSDOM(renderedHtml(page)).window.document;
	}

	// What stands in the row, by the id of the item or of the control in it.
	const row = (document: Document) =>
		[...document.querySelectorAll(".toolbar > *")].map((item) => item.id || item.querySelector("[id]")!.id);

	it("keeps every control in the one row that scrolls sideways, ahead of the long warnings", async () => {
		assert.deepStrictEqual(row(await open({ technologyCountryIcons: true })), [
			"tech-folder-container", "tech-name-mode", "tech-country-container", "show-loc-warning", "country-index-warning",
		]);
		assert.deepStrictEqual(row(await open({ technologyCountryIcons: true, gfxIndex: true })), [
			"tech-folder-container", "tech-name-mode", "tech-country-container", "show-loc-warning",
		]);
		assert.deepStrictEqual(row(await open({})), ["tech-folder-container", "tech-name-mode", "show-loc-warning"]);
	});

	it("lies over the tree, which starts below it", async () => {
		const document = await open({});
		const css = [...document.querySelectorAll("style")].map((style) => style.textContent).join("\n");

		assert.strictEqual(document.querySelector("#techtreecontent ~ .toolbar-outer")?.querySelector("option")?.value, "techfolder_alpha");
		assert.match(css, new RegExp(`\\.st-mainContent \\{[^}]*margin-top: ${TOOLBAR_HEIGHT}px;`));
	});

	it("hides the localisation warning until a name is asked for", async () => {
		const document = await open({});

		assert.strictEqual(document.defaultView!.getComputedStyle(document.getElementById("show-loc-warning")!).display, "none");
	});
});
