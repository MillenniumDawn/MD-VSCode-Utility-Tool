import * as assert from "assert";
import { buildCharacterPreviewPayload } from "../../../../previewdef/character/build";
import { CharactersLoaderResult } from "../../../../previewdef/character/loader";
import { HOICharacter } from "../../../../previewdef/character/schema";
import { readTraitFile } from "../../../../util/characterTraits";
import { StyleTable } from "../../../../util/styletable";
import { parse } from "../../hoi";
import { handOver } from "../../host";

function commander(id: string, traits: string[]): HOICharacter {
	return {
		id,
		name: id,
		descKey: `${id}_desc`,
		portraits: [],
		roles: [{ kind: "corps_commander", traits, skills: [], modifiers: [], researchBonuses: [] }],
	} as unknown as HOICharacter;
}

describe("character preview payload", () => {
	beforeEach(() => handOver({ workspace: { getConfiguration: () => ({}) as any } }));

	it("gives characters that share a trait the same card, each with its own list", async () => {
		const loadResult: CharactersLoaderResult = {
			characters: {
				characters: [
					commander("first", ["brave", "brave", "careful"]),
					commander("second", ["careful", "brave"]),
				],
			},
			gfxFiles: [],
			modifierDefinitions: {},
			traits: {},
		} as unknown as CharactersLoaderResult;

		const { cards } = await buildCharacterPreviewPayload(loadResult, new StyleTable());

		const [first, second] = cards.map((card) => card.traits);
		assert.deepStrictEqual(first!.map((t) => t.id), ["brave", "brave", "careful"]);
		assert.deepStrictEqual(second!.map((t) => t.id), ["careful", "brave"]);
		assert.strictEqual(first![0], first![1]);
		assert.strictEqual(second![1], first![0]);
		assert.strictEqual(second![0], first![2]);
	});

	it("shows a trait's equipment bonus as percentages and its other blocks as modifiers", async () => {
		const traits = readTraitFile(parse(`
			leader_traits = { designer = {
				equipment_bonus = { mbt_hull = { build_cost_ic = -0.05 armor_value = 0.03 instant = yes } }
				sub_unit_modifiers = { destroyer = { naval_speed_factor = 0.05 max_dig_in = 1 } }
			} }
		`), "country_leader", "common/country_leader/TST_traits.txt", new Set());
		const loadResult = {
			characters: { characters: [commander("first", ["designer"])] },
			gfxFiles: [],
			modifierDefinitions: {},
			traits,
		} as unknown as CharactersLoaderResult;

		const { cards } = await buildCharacterPreviewPayload(loadResult, new StyleTable());

		assert.deepStrictEqual(
			cards[0]!.traits[0]!.groups.map(({ title, lines }) => [title, ...lines.map((l) => `${l.key} ${l.value} ${l.tone}`)]),
			[
				["mbt_hull", "build_cost_ic -5% good", "armor_value +3% good"],
				["destroyer", "naval_speed_factor +5% good", "max_dig_in +1 good"],
			],
		);
	});
});
