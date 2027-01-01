import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as guiwindowindex from "../../../../util/guiwindowindex";
import * as modifiers from "../../../../util/modifiers";
import { parseHoi4File, resolveScriptVariables } from "../../../../hoiformat/hoiparser";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { LoaderSession } from "../../../../util/loader/loader";
import { DecisionsLoader, vanillaDecisionsGfxFile } from "../../../../previewdef/decision/loader";
import { handOver } from "../../host";

describe("previewdef/decision/loader gfx dependencies", () => {
	const spriteFile = "interface/TST_decisions.gfx";
	const requested: string[][] = [];

	beforeEach(() => {
		requested.length = 0;
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
		// Only the sprite the decision names resolves, so a loader that never asks about it gets nothing.
		mock.method(gfxindex, "getGfxContainerFiles", async (names: (string | undefined)[]) => {
			requested.push(names.filter((name): name is string => name !== undefined));
			return names.includes("GFX_decision_tst_icon") ? [spriteFile] : [];
		});
		mock.method(modifiers, "loadModifierDefinitions", async () => ({ definitions: {}, files: [] }));
		mock.method(guiwindowindex, "findContainerWindows", async () => ({}));
		mock.method(fileloader, "getDescriptorDecisionGfx", async () => []);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) =>
			path === vanillaDecisionsGfxFile ? path : undefined,
		);
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
	});

	it("subscribes to the .gfx files its sprites come from", async () => {
		const loader = new DecisionsLoader("common/decisions/TST.txt", async () =>
			"TST_category = { TST_decision = { icon = tst_icon } }",
		);
		// The category and scripted GUI folders are read through loaders of their own.
		const noDefinitions = { load: async () => ({ result: [], dependencies: [] }) };
		Object.assign(loader, { categoriesLoader: noDefinitions, scriptedGuisLoader: noDefinitions });
		const { result, dependencies } = await loader.load(new LoaderSession(false));

		assert.deepStrictEqual(requested, [["GFX_decision_tst_icon"]]);
		for (const gfx of [spriteFile, vanillaDecisionsGfxFile]) {
			assert.ok(result.gfxFiles.includes(gfx), `${gfx} is drawn from`);
			assert.ok(dependencies.includes(gfx), `${gfx} is a dependency`);
		}
	});

	it("reads the value of a constant the file sets", async () => {
		const loader = new DecisionsLoader("common/decisions/TST.txt", async () => `
			@cooldown = 20
			TST_category = { TST_decision = { cost = @cooldown days_re_enable = @cooldown } }
		`);
		const noDefinitions = { load: async () => ({ result: [], dependencies: [] }) };
		Object.assign(loader, { categoriesLoader: noDefinitions, scriptedGuisLoader: noDefinitions });
		const { result } = await loader.load(new LoaderSession(false));

		const found = result.decisions.categories[0]?.decisions[0];
		assert.strictEqual(found?.cost, 20);
		assert.strictEqual(found?.daysReEnable, 20);
	});

	it("reads the category and scripted GUI folders once for every decision preview", async () => {
		const parsed: string[] = [];
		mock.method(fileloader, "listFilesFromModOrHOI4", async () => ["shared.txt"]);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		mock.method(fileloader, "parseHoi4FileUncached", async (path: string, options?: { resolve?: boolean }) => {
			parsed.push(path.replace(/\\/g, "/"));
			const node = parseHoi4File("@order = 7 TST_category = { priority = @order }");
			return options?.resolve ? resolveScriptVariables(node) : node;
		});
		const open = async (file: string) =>
			(await new DecisionsLoader(file, async () => "TST_category = { TST_decision = { } }").load(new LoaderSession(false))).result;

		assert.strictEqual((await open("common/decisions/A.txt")).categories.TST_category?.priority, 7);
		assert.strictEqual((await open("common/decisions/B.txt")).categories.TST_category?.priority, 7);
		assert.deepStrictEqual(parsed.sort(), ["common/decisions/categories/shared.txt", "common/scripted_guis/shared.txt"]);
	});
});
