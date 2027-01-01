import * as assert from "assert";
import { mock } from "node:test";
import { conditionToString } from "../../../../hoiformat/condition";
import { buildDecisionGraphPayload } from "../../../../previewdef/decision/graph";
import { getDecisionsFromFile } from "../../../../previewdef/decision/schema";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as localisationIndex from "../../../../util/localisationIndex";
import { StyleTable } from "../../../../util/styletable";
import { handOver } from "../../host";
import { parse } from "../../hoi";

describe("previewdef/decision/graph payload", () => {
	it("gives a custom cost its text, instead of the cost in political power", async () => {
		handOver({ workspace: { getConfiguration: () => ({ localisationIndex: true }) as never } });
		refreshFeatureFlags();
		mock.method(localisationIndex, "getLocalisedTextQuick", async (key: string, use = "text") => `${use} of ${key}`);
		try {
			const payload = await buildDecisionGraphPayload({
				decisions: getDecisionsFromFile(parse(`
					cat = {
						custom = { cost = 5 custom_cost_text = cost_1_5 }
						plain = { cost = 5 }
					}
				`), "test.txt"),
				categories: {}, scriptedGuis: {}, guiWindows: {}, modifierDefinitions: {}, gfxFiles: [],
			}, new StyleTable());

			const costs = payload.nodes.flatMap((node) => node.kind === "decision" ? [[node.customCost, node.badges]] : []);
			assert.deepStrictEqual(costs, [
				[{ key: "cost_1_5", text: "cost of cost_1_5" }, []],
				[undefined, ["Cost 5"]],
			]);
		} finally {
			mock.restoreAll();
			handOver({ workspace: { getConfiguration: () => ({}) } });
			refreshFeatureFlags();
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

	it("writes a timer as days, by number or by the name of its variable", async () => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		const decisions = getDecisionsFromFile(parse(`
			cat = {
				number = { days_remove = 90 days_re_enable = 0 }
				variable = { days_remove = var:t_days days_re_enable = ROOT.t_days }
				neither = { }
			}
		`), "test.txt");
		const payload = await buildDecisionGraphPayload({
			decisions, categories: {}, scriptedGuis: {}, guiWindows: {},
			modifierDefinitions: {}, gfxFiles: [],
		}, new StyleTable());

		assert.deepStrictEqual(
			payload.nodes.flatMap((node) => (node.kind === "decision" ? [node.badges] : [])),
			[["Runs 90d", "Cooldown 0d"], ["Runs var:t_days days", "Cooldown ROOT.t_days days"], []],
		);
	});
});
