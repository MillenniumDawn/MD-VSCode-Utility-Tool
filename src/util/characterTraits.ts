import { Node, Token } from "../hoiformat/hoiparser";
import {
	getDescriptorCharacterTraitStructuralKeys,
	hoiFilesExpiryToken,
	listFilesFromModOrHOI4,
	parseHoi4FileUncached,
} from "./fileloader";
import { childNodes, readModifierPairsFromNode, readScalar } from "../hoiformat/rawblock";
import { ModifierPair } from "../previewdef/sharedpayload";
import { PromiseCache } from "./cache";
import { debug } from "./debug";
import { getConfiguration } from "./vsccommon";

/*
 * Turning `traits = { army_chief_planning_3 }` into the modifiers that trait actually grants.
 *
 * A character carries no modifiers of its own. Everything it does to a country is written in the
 * traits it names, and those live in three directories that spell a trait three different ways:
 *
 *   common/country_leader/    politician and advisor traits, wrapped in `leader_traits = { }`.
 *                             Modifiers are written FLAT at the trait's top level, by the base
 *                             game and Millennium Dawn alike; a `modifier = { }` block occurs too,
 *                             often in the same directory.
 *   common/unit_leader/       commander traits, also wrapped in `leader_traits = { }`, with
 *                             `modifier`, `non_shared_modifier` and the two per-role blocks, plus
 *                             flat skill fields of their own.
 *   common/scientist_traits/  no wrapper at all -- the traits are the file's own children.
 *
 * Two rules cover all three. The wrapper is found rather than assumed: a file that has a
 * `leader_traits` node contributes its children, and a file that does not contributes its own. And
 * a flat scalar is a modifier unless it is named in `structuralKeys` below -- which is what makes
 * `army_chief_logistics_1 = { sprite = 6  experience_gain_army = 0.05 ... }` produce a modifier
 * line instead of nothing.
 *
 * Where that guesses wrong the symptom is a nonsense line on a card and the fix is one entry in
 * `structuralKeys`, or, for a key only one mod writes, in the characterTraitStructuralKeys setting
 * or a `character_trait_structural_keys = { }` list in its .mod file. That is the same trade, and
 * the same remedy, as builtinOverrides in util/modifiers.ts.
 */

export type TraitSource = "country_leader" | "unit_leader" | "scientist";

// A named run of pairs out of a trait: a `non_shared_modifier` block, a per-role block, or one
// equipment archetype. Formatted into a ModifierGroup by the payload builder, which is where the
// titles get localised.
interface TraitModifierGroup {
	// The block's own key -- `non_shared_modifier`, `field_marshal_modifier` -- or, for an
	// equipment bonus, the archetype.
	title: string;
	modifiers: ModifierPair[];
	// Set when the pairs are equipment stats rather than modifiers.
	equipment?: true;
}

export interface CharacterTrait {
	id: string;
	source: TraitSource;
	// `type = land`, or the braced form `type = { land navy }` a few Millennium Dawn traits use.
	types: string[];
	traitType: string | undefined;
	modifiers: ModifierPair[];
	// `attack_skill = 1` and friends: a commander trait grants skill points as well as modifiers,
	// and they are not modifiers, so they are drawn as their own run.
	skillBonuses: ModifierPair[];
	groups: TraitModifierGroup[];
	researchBonuses: ModifierPair[];
	// The trait's medal, as the game names it. Three shapes, one per directory:
	//
	//   scientist_traits  `icon = GFX_scientist_trait_genius`, a sprite name outright.
	//   country_leader    `sprite = 13`, a 1-based frame of the GFX_idea_traits_strip sheet.
	//   unit_leader       neither -- the game looks up `GFX_trait_<id>` by convention.
	//
	// Both fields stay raw here; turning them into a sprite name is the character preview's job,
	// because the convention case needs to know that the id came from common/unit_leader.
	icon: string | undefined;
	spriteFrame: number | undefined;
	file: string;
	token: Token | undefined;
}

export type CharacterTraits = Record<string, CharacterTrait>;

const traitDirectories: { path: string; source: TraitSource }[] = [
	{ path: "common/country_leader", source: "country_leader" },
	{ path: "common/unit_leader", source: "unit_leader" },
	{ path: "common/scientist_traits", source: "scientist" },
];

// Blocks read for their structure rather than their contents. Every one of these is either handled
// explicitly below or deliberately dropped, and naming them here is what keeps their insides out of
// the flat-scalar sweep -- most importantly `ai_will_do` and `new_commander_weight`, which contain
// `modifier = { factor = 3 ... }` blocks that are weights on an AI decision, not effects on a
// country.
//
// This list is a denylist over a sweep that calls everything else a modifier, so it is only right if
// it names every metadata scalar the real files write. Audit it rather than guess -- enumerate the
// flat scalars the mod actually writes at trait level and read the ones that are not modifiers:
//
//   grep -rhP "^\t\t[A-Za-z_][A-Za-z0-9_]* *= *[^{ ]" common/unit_leader/*.txt \
//     | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*) *=.*/\1/' | sort | uniq -c | sort -rn
//
// (the same depth for common/scientist_traits, whose traits sit one level up with no
// `leader_traits` wrapper, so `^	` rather than `^		`), and common/country_leader likewise. Run
// over the base game and Millennium Dawn both, it turns up nothing that is not a modifier but the
// entries below and the `*_skill*` fields, which have their own home. A key only one mod writes
// belongs in that mod's setting or .mod file rather than here.
const structuralKeys = new Set([
	"modifier",
	"non_shared_modifier",
	"corps_commander_modifier",
	"field_marshal_modifier",
	"equipment_bonus",
	"targeted_modifier",
	"research_bonus",
	"sub_unit_modifiers",
	"trait_xp_factor",
	"ai_will_do",
	"new_commander_weight",
	"gain_xp",
	"gain_xp_leader",
	"allowed",
	"prerequisites",
	"daily_effect",
	"on_add",
	"on_remove",
	"specialization",
	// Scalars that describe the trait rather than what it does.
	"random",
	"sprite",
	"icon",
	"name",
	"desc",
	"type",
	"trait_type",
	"cost",
	"gui_row",
	"gui_column",
	"num_parents_needed",
	"parent",
	"mutually_exclusive",
	"enable_ability",
	// The advisor system a commander trait hangs off: which high command slot it fills, and the three
	// country_leader traits it upgrades into. They name other things rather than granting anything,
	// so without them `hunter_killer` reports a "Slot: high_command" line the game never applies.
	"slot",
	"specialist_advisor_trait",
	"expert_advisor_trait",
	"genius_advisor_trait",
	"show_in_combat",
	"gain_xp_on_spotting",
	"override_effect_tooltip",
	"custom_effect_tooltip",
	"custom_prerequisite_tooltip",
	"custom_gain_xp_trigger_tooltip",
	// A localisation key to print, written flat on base-game politician traits as well as inside
	// their `modifier = { }` blocks.
	"custom_modifier_tooltip",
	// How close to the front the base game's cautious and reckless generals keep their units.
	"leader_default_proximity_offset",
]);

// The per-role modifier blocks, in the order a card draws them.
const groupBlocks = [
	"non_shared_modifier",
	"corps_commander_modifier",
	"field_marshal_modifier",
];

// Skill fields a unit_leader trait grants, plus the `_factor` variants. Matched by suffix so
// `attack_skill` and `attack_skill_factor` both land here rather than in the modifier sweep, where
// they would be looked up under a MODIFIER_ key that does not exist.
const skillSuffixes = ["_skill", "_skill_factor"];

export interface CharacterTraitsResult {
	traits: CharacterTraits;
	// The files the traits were read out of, so the preview can report them as dependencies and
	// refresh when one of them is edited.
	files: string[];
}

/**
 * Every trait the mod and the game between them define, by id. A mod file redefining a trait the
 * game ships wins, because listFilesFromModOrHOI4 lists the mod's copy and the later assignment
 * overwrites.
 *
 * Read with the resolving pass: Millennium Dawn writes `@tier1 = 5` at the top of its advisor trait
 * files and `command_cap_increase = @tier1` inside them, and without it the card shows the reader
 * `@tier1` instead of the number.
 *
 * The result is shared between callers and must not be modified. It is kept until a trait file
 * changes, or the files listed or the mod's structural keys do. A rebuild parses every trait file
 * again, but not through the shared parse cache: the roughly eighty trait files of a big mod would
 * miss all sixty-four of its entries and push out what other previews had cached, for trees nothing
 * reads once the result is built.
 */
export async function loadCharacterTraits(): Promise<CharacterTraitsResult> {
	// The structural keys and the listing go into the cache key rather than the expiry token: a
	// settings edit, a .mod edit or a new trait file then reads as a different request, not as a
	// change to something the cache has to notice.
	const extraStructuralKeys = [
		...new Set(
			[
				...(getConfiguration().characterTraitStructuralKeys ?? []),
				...(await getDescriptorCharacterTraitStructuralKeys()),
			].map((key) => key.toLowerCase()),
		),
	];
	const key: TraitsCacheKey = [extraStructuralKeys, await listTraitFiles()];
	return characterTraitsCache.get(JSON.stringify(key));
}

interface TraitFile {
	path: string;
	source: TraitSource;
}

type TraitsCacheKey = [extraStructuralKeys: string[], files: TraitFile[]];

// What the key leaves unsaid is whether a listed file changed, which is what the expiry token is for.
// It is checked on every get (`nonExpireLife: 0`): the default skips the check for 200 ms after the
// last read, which would serve the previous text to a render that follows an edit that closely.
// One entry is enough, as the key is the same for every character file of a mod.
const characterTraitsCache = new PromiseCache<CharacterTraitsResult>({
	factory: (key) => readCharacterTraits(JSON.parse(key) as TraitsCacheKey),
	expireWhenChange: (key) =>
		hoiFilesExpiryToken((JSON.parse(key) as TraitsCacheKey)[1].map((file) => file.path)),
	nonExpireLife: 0,
	life: 60 * 1000,
	maxSize: 1,
});

async function listTraitFiles(): Promise<TraitFile[]> {
	const found: TraitFile[] = [];
	for (const directory of traitDirectories) {
		let files: string[];
		try {
			files = await listFilesFromModOrHOI4(directory.path);
		} catch (e) {
			// A workspace with no such folder is normal, not an error: the traits it would have held
			// simply come back unknown, which the preview says out loud.
			debug(`No trait files in ${directory.path}`, e);
			continue;
		}

		for (const file of files) {
			if (file.toLowerCase().endsWith(".txt")) {
				found.push({ path: `${directory.path}/${file}`, source: directory.source });
			}
		}
	}
	return found;
}

async function readCharacterTraits([extraKeys, files]: TraitsCacheKey): Promise<CharacterTraitsResult> {
	const extraStructuralKeys = new Set(extraKeys);
	const result: CharacterTraits = {};

	// Every file is reported whether or not it parses: an edit to a file that fails should bring the
	// preview back.
	for (const { path, source } of files) {
		try {
			const node = await parseHoi4FileUncached(path, { resolve: true });
			Object.assign(result, readTraitFile(node, source, path, extraStructuralKeys));
		} catch (e) {
			// One unparseable file must not cost the preview every other trait.
			debug(`Failed to read traits from ${path}`, e);
		}
	}

	return { traits: result, files: files.map((file) => file.path) };
}

/**
 * The traits in one parsed file. Exported so the tests can pin the three wrapper shapes without a
 * workspace. `extraStructuralKeys`, lower-cased, are the mod's own additions to `structuralKeys`.
 */
export function readTraitFile(
	node: Node,
	source: TraitSource,
	file: string,
	extraStructuralKeys: ReadonlySet<string> = new Set(),
): CharacterTraits {
	const result: CharacterTraits = {};

	const wrappers = childNodes(node).filter(
		(child) => child.name?.toLowerCase() === "leader_traits",
	);

	// No `leader_traits` anywhere in the file means the traits are the file's own children, which
	// is how common/scientist_traits is written.
	const traitNodes =
		wrappers.length > 0 ? wrappers.flatMap(childNodes) : childNodes(node);

	for (const traitNode of traitNodes) {
		const trait = readTrait(traitNode, source, file, extraStructuralKeys);
		if (trait) {
			result[trait.id] = trait;
		}
	}

	return result;
}

function readTrait(
	node: Node,
	source: TraitSource,
	file: string,
	extraStructuralKeys: ReadonlySet<string>,
): CharacterTrait | undefined {
	const id = node.name;
	if (!id || !Array.isArray(node.value)) {
		return undefined;
	}

	const trait: CharacterTrait = {
		id,
		source,
		types: [],
		traitType: undefined,
		modifiers: [],
		skillBonuses: [],
		groups: [],
		researchBonuses: [],
		icon: undefined,
		spriteFrame: undefined,
		file,
		token: node.nameToken ?? undefined,
	};

	for (const child of node.value) {
		const name = child.name?.toLowerCase();
		if (!name) {
			continue;
		}

		if (name === "type") {
			trait.types.push(...readTypes(child));
			continue;
		}

		if (name === "trait_type") {
			const value = readScalar(child.value);
			trait.traitType = typeof value === "string" ? value : undefined;
			continue;
		}

		if (name === "modifier") {
			trait.modifiers.push(...readModifierPairsFromNode(child));
			continue;
		}

		if (name === "research_bonus") {
			trait.researchBonuses.push(...readModifierPairsFromNode(child));
			continue;
		}

		if (groupBlocks.includes(name)) {
			pushGroup(trait.groups, { title: name, modifiers: readModifierPairsFromNode(child) });
			continue;
		}

		if (name === "equipment_bonus") {
			// One group per archetype, so `heavy_tank_chassis` says which equipment the bonus is on
			// rather than the numbers floating loose.
			for (const archetype of childNodes(child)) {
				if (!archetype.name || !Array.isArray(archetype.value)) {
					continue;
				}
				pushGroup(trait.groups, {
					title: archetype.name,
					modifiers: readModifierPairsFromNode(archetype).filter(
						(pair) => pair.key.toLowerCase() !== "instant",
					),
					equipment: true,
				});
			}
			continue;
		}

		if (name === "sub_unit_modifiers") {
			// One group per sub-unit, so `destroyer_leader`'s naval damage and torpedo bonuses say
			// which hulls they land on. The `units = { }` adjuster list inside each block is a nested
			// block and readModifierPairsFromNode drops it for us.
			for (const subUnit of childNodes(child)) {
				if (!subUnit.name || !Array.isArray(subUnit.value)) {
					continue;
				}
				pushGroup(trait.groups, { title: subUnit.name, modifiers: readModifierPairsFromNode(subUnit) });
			}
			continue;
		}

		// Read for the medal rather than for what the trait grants, so both stay in structuralKeys
		// above -- these two handlers are the only readers, and they run first.
		if (name === "icon") {
			const value = readScalar(child.value);
			trait.icon = typeof value === "string" ? value : undefined;
			continue;
		}

		if (name === "sprite") {
			// Millennium Dawn writes `sprite = 13 #Needed since Uruguay uses this in an advisor.`, so
			// this arrives as a number from a well-formed file and as anything at all from a
			// mistyped one. A frame index that is not a positive integer is dropped rather than
			// turned into frame NaN of a sprite sheet.
			const value = readScalar(child.value);
			const frame = typeof value === "number" ? value : Number(value);
			trait.spriteFrame =
				Number.isInteger(frame) && frame > 0 ? frame : undefined;
			continue;
		}

		if (structuralKeys.has(name) || extraStructuralKeys.has(name)) {
			continue;
		}

		// Nothing named it, so it is a flat scalar the mod wrote at the trait's top level. In
		// Millennium Dawn that is where nearly every politician and advisor modifier lives.
		if (Array.isArray(child.value)) {
			continue;
		}
		const value = readScalar(child.value);
		if (value === undefined) {
			continue;
		}
		if (skillSuffixes.some((suffix) => name.endsWith(suffix))) {
			trait.skillBonuses.push({ key: child.name as string, value });
		} else {
			trait.modifiers.push({ key: child.name as string, value });
		}
	}

	return trait;
}

// `type = land` and `type = { land navy }` both occur, sometimes in the same file.
function readTypes(node: Node): string[] {
	if (Array.isArray(node.value)) {
		return node.value
			.map((child) => child.name)
			.filter((name): name is string => name !== null);
	}
	const value = readScalar(node.value);
	return typeof value === "string" ? [value] : [];
}

function pushGroup(groups: TraitModifierGroup[], group: TraitModifierGroup): void {
	if (group.modifiers.length > 0) {
		groups.push(group);
	}
}
