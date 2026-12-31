import * as assert from "assert";
import type * as vscode from "vscode";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { renderTechnologyFile } from "../../../../previewdef/technology/contentbuilder";
import { TechnologyTreeLoader } from "../../../../previewdef/technology/loader";
import { getTechnologyTrees, TechnologyTree } from "../../../../previewdef/technology/schema";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { parse } from "../../hoi";
import { handOver } from "../../host";
import { assertPageGetsTable } from "../../i18ntable";

function loaderFor(technologyTrees: TechnologyTree[], ...windows: string[]): TechnologyTreeLoader {
	const guiFiles = windows.map((source, i) => ({
		file: `${i}.gui`,
		data: convertNodeToJson<GuiFile>(parse(`guiTypes = { ${source} }`), guiFileSchema),
	}));
	const loader = new TechnologyTreeLoader("test.txt");
	loader.load = async () => ({
		result: { technologyTrees, guiFiles, gfxFiles: [], equipmentArchetypes: {}, countryTagsByFolder: {} },
		dependencies: [],
	});
	return loader;
}

async function render(technologyTrees: TechnologyTree[], ...windows: string[]) {
	const page = await renderTechnologyFile(loaderFor(technologyTrees, ...windows), {} as vscode.Uri, {} as vscode.Webview);
	assert.ok(typeof page !== "string" && page.update?.data);
	const { contentHtml, folders } = page.update.data;
	assert.ok(typeof contentHtml === "string");
	return { contentHtml, folders };
}

describe("previewdef/technology folder lookups", () => {
	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
	});

	it("hands the page the translation table ahead of its scripts", async () => {
		const trees = getTechnologyTrees(parse("technologies = { start = { folder = { name = alpha } } }"));
		const loader = loaderFor(trees, "containerWindowType = { name = countrytechtreeview containerWindowType = { name = alpha } }");

		await assertPageGetsTable("techtree.js", webview => renderTechnologyFile(loader, {} as vscode.Uri, webview));
	});

	it("uses the first matching folder, item and tree, including the large item fallback", async () => {
		const trees = getTechnologyTrees(parse(`technologies = {
			start = { folder = { name = alpha } }
			other = { folder = { name = alpha } }
		}`));
		trees[1].startTechnology = "start";
		const { contentHtml } = await render(trees, `
			containerWindowType = { name = CountryTechTreeView
				containerWindowType = { name = alpha gridboxType = { name = start_tree } }
			}
			containerWindowType = { name = techtree_alpha_item windowType = { name = first } }
		`, `
			containerWindowType = { name = countrydoctrineview containerWindowType = { name = alpha } }
			containerWindowType = { name = techtree_alpha_item windowType = { name = second } }
		`);
		assert.match(contentHtml, /data-tech-id="start" data-tech-small="1"/);
		assert.match(contentHtml, /data-window-name="first"/);
		assert.doesNotMatch(contentHtml, /data-tech-id="other"|data-window-name="second"/);
	});

	it("looks up grids once per tree and keeps folder order and case-sensitive matches", async () => {
		const trees = getTechnologyTrees(parse(`technologies = {
			start = { folder = { name = Beta } }
			next = { folder = { name = alpha } }
		}`));
		let reads = 0;
		Object.defineProperty(trees[0], "startTechnology", { get() { reads++; return "start"; } });
		const { contentHtml, folders } = await render(trees, `
			containerWindowType = { name = COUNTRYDOCTRINEVIEW
				containerWindowType = { name = beta }
				containerWindowType = { name = alpha
					gridboxType = { name = NEXT_tree }
					gridboxType = { name = unknown_tree }
					gridboxType = { name = next_tree }
				}
			}
			containerWindowType = { name = techtree_alpha_small_item }
		`);
		assert.deepStrictEqual(folders, ["Beta", "alpha"]);
		assert.match(contentHtml, /Can't find technology folder Beta/);
		assert.strictEqual(contentHtml.match(/data-tech-id="next"/g)?.length, 1);
		assert.match(contentHtml, /data-window-name="techtree_alpha_small_item"/);
		assert.strictEqual(reads, 1);
	});

	it("asks for the game folder when no interface file was found", async () => {
		const trees = getTechnologyTrees(parse("technologies = { start = { folder = { name = alpha } } }"));
		const page = await renderTechnologyFile(loaderFor(trees), {} as vscode.Uri, { asWebviewUri: (uri: unknown) => uri, cspSource: "" } as any);

		assert.ok(typeof page === "string");
		assert.match(page.replaceAll("&nbsp;", " "), /interface\/countrytechtreeview\.gui from the game\.&#10;Run the command &quot;Select HOI4 Install Path&quot;/);
	});
});
