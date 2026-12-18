import * as assert from "node:assert";
import { mock } from "node:test";
import * as fileloader from "../../../util/fileloader";
import { parse } from "../hoi";
import { fresh, handOver } from "../host";

type TraitsModule = typeof import("../../../util/characterTraits");

const leaders = "common/country_leader/leaders.txt";
const commanders = "common/unit_leader/commanders.txt";

const leaderTraits = `
leader_traits = {
	my_trait = {
		my_category = land_doctrine
		army_attack_factor = 0.05
	}
}
`;
const commanderTraits = `
leader_traits = {
	my_commander = {
		attack_skill = 1
	}
}
`;

describe("util/characterTraits memo", () => {
	let contents: Map<string, string>;
	let versions: Map<string, number>;
	let listings: Map<string, string[]>;
	let parsed: string[];
	let configuredKeys: string[];
	let descriptorKeys: string[];
	let loadCharacterTraits: TraitsModule["loadCharacterTraits"];

	// What the editor reports for a saved file: a new modification time, and a new text to read.
	function edit(path: string, content: string): void {
		contents.set(path, content);
		versions.set(path, (versions.get(path) ?? 0) + 1);
	}

	async function myTraitKeys(): Promise<string[] | undefined> {
		return (await loadCharacterTraits()).traits["my_trait"]?.modifiers.map((pair) => pair.key);
	}

	beforeEach(() => {
		contents = new Map([[leaders, leaderTraits], [commanders, commanderTraits]]);
		versions = new Map([[leaders, 1], [commanders, 1]]);
		// No scientist_traits folder: the listing throws for it, as it does for a workspace without one.
		listings = new Map([
			["common/country_leader", ["leaders.txt", "notes.md"]],
			["common/unit_leader", ["commanders.txt"]],
		]);
		parsed = [];
		configuredKeys = [];
		descriptorKeys = [];

		handOver({ workspace: { getConfiguration: () => ({ characterTraitStructuralKeys: configuredKeys }) } });
		mock.method(fileloader, "getDescriptorCharacterTraitStructuralKeys", async () => descriptorKeys);
		mock.method(fileloader, "listFilesFromModOrHOI4", async (folder: string) => {
			const listing = listings.get(folder);
			if (listing === undefined) {
				throw new Error(`no such folder ${folder}`);
			}
			return listing;
		});
		mock.method(fileloader, "parseAndResolveHoi4FileCached", async (path: string) => {
			parsed.push(path);
			const content = contents.get(path);
			if (content === undefined) {
				throw new Error(`cannot read ${path}`);
			}
			return parse(content);
		});
		mock.method(fileloader, "hoiFilesExpiryToken", async (paths: string[]) =>
			paths.map((path) => `${path}@${versions.get(path)}`).join("|"),
		);
		// A copy with an empty memo, so no test starts from what an earlier one left behind.
		({ loadCharacterTraits } = fresh<TraitsModule>("../../util/characterTraits"));
	});

	afterEach(() => {
		mock.restoreAll();
	});

	it("parses nothing on the second load and hands back the same traits", async () => {
		const first = await loadCharacterTraits();
		assert.deepStrictEqual(parsed, [leaders, commanders]);
		assert.deepStrictEqual(first.files, [leaders, commanders]);
		assert.ok(first.traits["my_trait"]);
		assert.ok(first.traits["my_commander"]);

		parsed.length = 0;
		const second = await loadCharacterTraits();
		assert.deepStrictEqual(parsed, []);
		assert.strictEqual(second, first);
	});

	it("picks up an edited trait file on the next load", async () => {
		assert.deepStrictEqual(await myTraitKeys(), ["my_category", "army_attack_factor"]);

		edit(leaders, "leader_traits = { my_trait = { navy_speed_factor = 0.1 } }");
		parsed.length = 0;
		assert.deepStrictEqual(await myTraitKeys(), ["navy_speed_factor"]);
		assert.deepStrictEqual(parsed, [leaders, commanders]);

		parsed.length = 0;
		await loadCharacterTraits();
		assert.deepStrictEqual(parsed, []);
	});

	it("keeps listing a file that does not parse, and reads it again once it is fixed", async () => {
		contents.delete(commanders);
		const broken = await loadCharacterTraits();
		assert.deepStrictEqual(broken.files, [leaders, commanders]);
		assert.ok(broken.traits["my_trait"]);
		assert.strictEqual(broken.traits["my_commander"], undefined);

		edit(commanders, commanderTraits);
		assert.ok((await loadCharacterTraits()).traits["my_commander"]);
	});

	it("picks up a trait file created after the last load", async () => {
		await loadCharacterTraits();
		const created = "common/country_leader/more.txt";
		edit(created, "leader_traits = { new_trait = { army_defence_factor = 0.1 } }");
		listings.set("common/country_leader", ["leaders.txt", "more.txt"]);

		parsed.length = 0;
		const { traits, files } = await loadCharacterTraits();
		assert.ok(traits["new_trait"]);
		assert.deepStrictEqual(files, [leaders, created, commanders]);
	});

	it("picks up a changed characterTraitStructuralKeys setting", async () => {
		assert.deepStrictEqual(await myTraitKeys(), ["my_category", "army_attack_factor"]);

		configuredKeys = ["My_Category"];
		parsed.length = 0;
		assert.deepStrictEqual(await myTraitKeys(), ["army_attack_factor"]);
		assert.deepStrictEqual(parsed, [leaders, commanders]);

		parsed.length = 0;
		await loadCharacterTraits();
		assert.deepStrictEqual(parsed, []);
	});

	it("picks up a changed character_trait_structural_keys list in the .mod file", async () => {
		assert.deepStrictEqual(await myTraitKeys(), ["my_category", "army_attack_factor"]);

		descriptorKeys = ["my_category"];
		assert.deepStrictEqual(await myTraitKeys(), ["army_attack_factor"]);
	});
});
