import * as assert from "node:assert";
import { buildIdeaPreviewPayload } from "../../../../previewdef/idea/build";
import { IdeasLoaderResult } from "../../../../previewdef/idea/loader";
import { getIdeasFromFile } from "../../../../previewdef/idea/schema";
import { StyleTable } from "../../../../util/styletable";
import { parse } from "../../hoi";
import { handOver } from "../../host";

describe("idea preview payload", () => {
	beforeEach(() => handOver({ workspace: { getConfiguration: () => ({}) as never } }));

	it("shows an equipment bonus as percentages, under the equipment it is for", async () => {
		const ideas = getIdeasFromFile(parse(`
			ideas = { country = { TST_arms_industry = {
				modifier = { political_power_gain = 0.05 }
				equipment_bonus = {
					infantry_equipment = { build_cost_ic = -0.05 soft_attack = 0.1 instant = yes }
				}
			} } }
		`), "common/ideas/TST.txt");
		const loadResult = { ideas, swaps: [], gfxFiles: [], modifierDefinitions: {} } as unknown as IdeasLoaderResult;

		const { cards } = await buildIdeaPreviewPayload(loadResult, new StyleTable());

		const read = (lines: { key: string; value: string; tone: string }[]) => lines.map((l) => [l.key, l.value, l.tone]);
		assert.deepStrictEqual(read(cards[0]!.modifiers), [["political_power_gain", "+0.05", "good"]]);
		assert.deepStrictEqual(cards[0]!.equipment.map(({ title, lines }) => [title, read(lines)]), [
			["infantry_equipment (instant)", [["build_cost_ic", "-5%", "good"], ["soft_attack", "+10%", "good"]]],
		]);
	});
});
