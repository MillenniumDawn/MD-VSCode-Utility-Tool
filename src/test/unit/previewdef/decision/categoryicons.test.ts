import * as assert from "assert";
import { mock } from "node:test";
import { getDecisionCategoriesFromFile } from "../../../../previewdef/decision/categories";
import { buildDecisionGraphPayload } from "../../../../previewdef/decision/graph";
import { DecisionsLoader } from "../../../../previewdef/decision/loader";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as guiwindowindex from "../../../../util/guiwindowindex";
import * as imagecache from "../../../../util/image/imagecache";
import { LoaderSession } from "../../../../util/loader/loader";
import * as modifiers from "../../../../util/modifiers";
import { StyleTable } from "../../../../util/styletable";
import { parse } from "../../hoi";
import { handOver } from "../../host";

describe("previewdef/decision category icons", () => {
	const lookedUp: (string | undefined)[] = [];

	beforeEach(() => {
		lookedUp.length = 0;
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		mock.method(gfxindex, "getGfxContainerFiles", async (names: (string | undefined)[]) => {
			lookedUp.push(...names);
			return [];
		});
		mock.method(imagecache, "getSpriteByGfxName", async (uri: string) => ({ image: { uri, width: 1, height: 1 } }) as never);
		mock.method(modifiers, "loadModifierDefinitions", async () => ({ definitions: {}, files: [] }));
		mock.method(guiwindowindex, "findContainerWindows", async () => ({}));
		mock.method(fileloader, "getDescriptorDecisionGfx", async () => []);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async () => undefined);
	});

	afterEach(() => mock.restoreAll());

	it("puts another prefix before the short icon name of a category than before that of a decision", async () => {
		const loader = new DecisionsLoader("t.txt", async () => "a = { d = { icon = x } } b = { }");
		const categories = getDecisionCategoriesFromFile(parse("a = { icon = x } b = { icon = GFX_full_name }"), "categories.txt");
		Object.assign(loader, {
			categoriesLoader: { load: async () => ({ result: categories, dependencies: [] }) },
			scriptedGuisLoader: { load: async () => ({ result: [], dependencies: [] }) },
		});
		const { result } = await loader.load(new LoaderSession(false));
		const { nodes } = await buildDecisionGraphPayload(result, new StyleTable());

		assert.deepStrictEqual(lookedUp, ["GFX_decision_x", "GFX_decision_category_x", "GFX_full_name"]);
		assert.deepStrictEqual(nodes.flatMap((node) => node.kind === "unresolved" ? [] : [[node.id, node.icon?.styleKey]]), [
			["c:a", "st-decision-icon-GFX_decision_category_x"],
			["d:d", "st-decision-icon-GFX_decision_x"],
			["c:b", "st-decision-icon-GFX_full_name"],
		]);
	});
});
