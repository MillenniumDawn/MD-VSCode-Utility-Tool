import * as assert from "assert";
import { buildCharacterPreviewPayload } from "../../../../previewdef/character/build";
import { CharactersLoaderResult } from "../../../../previewdef/character/loader";
import { HOICharacter } from "../../../../previewdef/character/schema";
import { StyleTable } from "../../../../util/styletable";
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
});
