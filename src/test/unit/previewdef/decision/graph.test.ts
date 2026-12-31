import * as assert from "assert";
import { mock } from "node:test";
import { conditionToString } from "../../../../hoiformat/condition";
import { categoriesByName, getDecisionCategoriesFromFile } from "../../../../previewdef/decision/categories";
import { buildDecisionGraphPayload } from "../../../../previewdef/decision/graph";
import { getDecisionsFromFile } from "../../../../previewdef/decision/schema";
import * as imagecache from "../../../../util/image/imagecache";
import { StyleTable } from "../../../../util/styletable";
import { handOver } from "../../host";
import { parse } from "../../hoi";

describe("previewdef/decision/graph payload", () => {
	it("draws a short icon name of a category from another sprite than a decision's", async () => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		mock.method(imagecache, "getSpriteByGfxName", async (name: string) =>
			({ image: { uri: name, width: 1, height: 1 } }) as never,
		);
		try {
			const payload = await buildDecisionGraphPayload({
				decisions: getDecisionsFromFile(parse("a = { d = { icon = x } } b = { }"), "test.txt"),
				categories: categoriesByName(getDecisionCategoriesFromFile(
					parse("a = { icon = x } b = { icon = GFX_full_name }"), "categories.txt",
				)),
				scriptedGuis: {}, guiWindows: {}, modifierDefinitions: {}, gfxFiles: [],
			}, new StyleTable());

			const icons = payload.nodes.flatMap((node) =>
				node.kind === "unresolved" ? [] : [[node.id, node.icon?.styleKey]],
			);
			assert.deepStrictEqual(icons, [
				["c:a", "st-decision-icon-GFX_decision_category_x"],
				["d:d", "st-decision-icon-GFX_decision_x"],
				["c:b", "st-decision-icon-GFX_full_name"],
			]);
		} finally {
			mock.restoreAll();
		}
	});

	it("carries nested chances and repetition through to decision edges", async () => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		const decisions = getDecisionsFromFile(parse(`
			cat = { d = { complete_effect = {
				random = { chance = 50 random = { chance = "runtime_chance"
					while = { limit = { has_war = yes } activate_mission = war_mission }
				} }
			} } }
		`), "test.txt");
		const payload = await buildDecisionGraphPayload({
			decisions, categories: {}, scriptedGuis: {}, guiWindows: {},
			modifierDefinitions: {}, gfxFiles: [],
		}, new StyleTable());

		const calls = payload.edges.filter(edge => !edge.structural);
		assert.strictEqual(calls.length, 1);
		assert.deepStrictEqual(calls[0]!.chances, [50, "runtime_chance"]);
		assert.strictEqual(calls[0]!.repeated, true);
		assert.strictEqual(conditionToString(calls[0]!.condition), "has_war = yes");
	});
});
