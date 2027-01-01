import { Node } from "../hoiformat/hoiparser";
import uniq from "lodash/uniq";
import {
	getDescriptorModifierFormatFiles,
	getFilePathFromModOrHOI4,
	hoiFilesExpiryToken,
	listFilesFromModOrHOI4,
	parseHoi4FileUncached,
} from "./fileloader";
import { PromiseCache } from "./cache";
import { getLocalisedTextQuick } from "./localisationIndex";
import { getFlags } from "./featureflags";
import { isSymbolNode } from "../hoiformat/schema";
import { debug } from "./debug";
import { Logger } from "./logger";
import { getConfiguration } from "./vsccommon";
import { ModifierPair, ModifierLine, ModifierTone } from "../previewdef/sharedpayload";

/*
 * Turning `stability_factor = -0.1` into "Stability: -10.0%" in red.
 *
 * Two things have to be worked out: what the modifier is called, and how its number reads. Neither
 * is written down in one place.
 *
 * The name has two conventions living side by side. A modifier the game itself defines is localised
 * under MODIFIER_<KEY IN CAPITALS> -- MODIFIER_STABILITY_FACTOR is "Stability". A modifier a mod
 * defines in common/modifier_definitions is localised under its own token, so
 * productivity_growth_modifier is "Monthly Productivity Growth". Both are tried, in that order.
 *
 * The number is the harder half. common/modifier_definitions gives value_type, precision, postfix
 * and color_type for every modifier a mod defines, and those are used exactly as written. The
 * modifiers the game defines itself have no such file -- the game holds their formatting
 * internally, and it is not readable from the game files at all.
 *
 * So for those this module guesses: a _factor in the key reads as a percentage, everything else as a
 * plain number. That is right for the large majority and wrong for a minority, and there is no way
 * to be exactly right without shipping a copy of a table only Paradox has. Where a base-game
 * modifier guesses wrong, add it to builtinOverrides below -- that is what the table is for, and a fix
 * is one line. Where only one mod needs a different format, that mod names a format file in the
 * modifierFormatFiles setting or a `modifier_format_files = { }` list in its .mod file instead.
 */

export interface ModifierDefinition {
	valueType: "number" | "percentage" | "percentage_in_hundred" | "yes_no";
	precision: number;
	colorType: ModifierTone;
	postfix: "none" | "days" | "hours" | "daily";
}

export type ModifierDefinitions = Record<string, ModifierDefinition>;

const modifierDefinitionsDir = "common/modifier_definitions";

// Game modifiers the _factor rule gets wrong: every one of these is written as a fraction and shown
// as a percentage, without the suffix that would give it away. Chosen by going through what the base
// game and Millennium Dawn actually write, rather than by transcribing the game's table -- this is
// the exception list, not a second copy of it. The audit, run in the game install and in the mod:
//
//   grep -rhoE "^[[:space:]]*[a-z_][a-z0-9_]*[[:space:]]*=[[:space:]]*-?[0-9]*\.[0-9]+" \
//       common/ideas common/country_leader common/unit_leader common/scientist_traits common/decisions \
//     | sed -E 's/^[[:space:]]*([a-z0-9_]+).*/\1/' | grep -v "_factor$" | sort | uniq -c | sort -rn
//
// lists every key written with a fraction; the ones below are those the game shows as a percentage,
// checked against documentation/modifiers_documentation.md to be modifiers at all. That file also says
// how many decimals the game shows, and a script that writes more of them gives a percentage away:
// `minimum_training_level = -0.05` with 0 decimals can only read as -5%. The wiki's lists of doctrines
// and traits copy the game's text, so they settle the rest. A modifier only one mod needs formatted
// differently belongs in that mod's format file, not here.
//
// Colour is not set here: which direction is good comes from the words and keys below, and a
// color_type only decides anything when a mod wrote one in common/modifier_definitions.
const builtinOverrides: Record<string, Partial<ModifierDefinition>> = {
	industrial_capacity_factory: { valueType: "percentage" },
	industrial_capacity_dockyard: { valueType: "percentage" },
	monthly_population: { valueType: "percentage" },
	conscription: { valueType: "percentage" },
	stability_weekly: { valueType: "percentage" },
	war_support_weekly: { valueType: "percentage" },
	min_export: { valueType: "percentage" },
	planning_speed: { valueType: "percentage" },
	surrender_limit: { valueType: "percentage" },
	send_volunteers_tension: { valueType: "percentage" },
	foreign_subversive_activites: { valueType: "percentage" },
	justify_war_goal_time: { valueType: "percentage" },
	research_sharing_per_country_bonus: { valueType: "percentage" },
	non_core_manpower: { valueType: "percentage" },
	mobilization_speed: { valueType: "percentage" },
	max_surrender_limit_offset: { valueType: "percentage" },
	weekly_casualties_war_support: { valueType: "percentage" },
	weekly_bombing_war_support: { valueType: "percentage" },
	weekly_convoys_war_support: { valueType: "percentage" },
	consumer_goods_expected_value: { valueType: "percentage" },
	command_power_gain_mult: { valueType: "percentage" },
	max_command_power_mult: { valueType: "percentage" },
	enemy_justify_war_goal_time: { valueType: "percentage" },
	generate_wargoal_tension: { valueType: "percentage" },
	join_faction_tension: { valueType: "percentage" },
	guarantee_tension: { valueType: "percentage" },
	lend_lease_tension: { valueType: "percentage" },
	request_lease_tension: { valueType: "percentage" },
	guarantee_cost: { valueType: "percentage" },
	license_purchase_cost: { valueType: "percentage" },
	license_air_purchase_cost: { valueType: "percentage" },
	license_armor_purchase_cost: { valueType: "percentage" },
	license_infantry_purchase_cost: { valueType: "percentage" },
	license_naval_purchase_cost: { valueType: "percentage" },
	license_production_speed: { valueType: "percentage" },
	license_tech_difference_speed: { valueType: "percentage" },
	refit_speed: { valueType: "percentage" },
	refit_ic_cost: { valueType: "percentage" },
	equipment_conversion_speed: { valueType: "percentage" },
	equipment_upgrade_xp_cost: { valueType: "percentage" },
	land_equipment_upgrade_xp_cost: { valueType: "percentage" },
	air_equipment_upgrade_xp_cost: { valueType: "percentage" },
	naval_equipment_upgrade_xp_cost: { valueType: "percentage" },
	cic_construction_boost: { valueType: "percentage" },
	military_industrial_organization_funds_gain: { valueType: "percentage" },
	military_industrial_organization_research_bonus: { valueType: "percentage" },
	military_industrial_organization_design_team_assign_cost: { valueType: "percentage" },
	military_industrial_organization_design_team_change_cost: { valueType: "percentage" },
	military_industrial_organization_industrial_manufacturer_assign_cost: { valueType: "percentage" },
	military_industrial_organization_size_up_requirement: { valueType: "percentage" },
	military_industrial_organization_policy_cooldown: { valueType: "percentage" },
	send_volunteer_divisions_required: { valueType: "percentage" },
	civil_war_involvement_tension: { valueType: "percentage" },
	enemy_declare_war_tension: { valueType: "percentage" },
	generate_wargoal_tension_against: { valueType: "percentage" },
	justify_war_goal_when_in_major_war_time: { valueType: "percentage" },
	forced_surrender_limit: { valueType: "percentage" },
	// States.
	recruitable_population: { valueType: "percentage" },
	local_manpower: { valueType: "percentage" },
	local_non_core_manpower: { valueType: "percentage" },
	local_factories: { valueType: "percentage" },
	local_resources: { valueType: "percentage" },
	local_supplies: { valueType: "percentage" },
	// Resistance and compliance in the states we occupy and, for the _on_our_occupied_states ones,
	// in ours that someone else occupies.
	resistance_target: { valueType: "percentage" },
	resistance_growth: { valueType: "percentage" },
	resistance_activity: { valueType: "percentage" },
	resistance_decay: { valueType: "percentage" },
	resistance_damage_to_garrison: { valueType: "percentage" },
	resistance_garrison_penetration_chance: { valueType: "percentage" },
	compliance_growth: { valueType: "percentage" },
	resistance_target_on_our_occupied_states: { valueType: "percentage" },
	resistance_growth_on_our_occupied_states: { valueType: "percentage" },
	resistance_damage_to_garrison_on_our_occupied_states: { valueType: "percentage" },
	resistance_decay_on_our_occupied_states: { valueType: "percentage" },
	compliance_growth_on_our_occupied_states: { valueType: "percentage" },
	// Intelligence. What we give away is written in whole percents.
	intelligence_agency_defense: { valueType: "percentage" },
	agency_upgrade_time: { valueType: "percentage" },
	subversive_activites_upkeep: { valueType: "percentage" },
	enemy_operative_intel_extraction_rate: { valueType: "percentage" },
	own_operative_intel_extraction_rate: { valueType: "percentage" },
	enemy_operative_recruitment_chance: { valueType: "percentage" },
	occupied_operative_recruitment_chance: { valueType: "percentage" },
	operative_death_on_capture_chance: { valueType: "percentage" },
	civilian_intel_to_others: { valueType: "percentage_in_hundred" },
	army_intel_to_others: { valueType: "percentage_in_hundred" },
	navy_intel_to_others: { valueType: "percentage_in_hundred" },
	airforce_intel_to_others: { valueType: "percentage_in_hundred" },
	// Land combat and leaders.
	army_org_regain: { valueType: "percentage" },
	attrition: { valueType: "percentage" },
	land_reinforce_rate: { valueType: "percentage" },
	max_planning: { valueType: "percentage" },
	coordination_bonus: { valueType: "percentage" },
	org_loss_when_moving: { valueType: "percentage" },
	pocket_penalty: { valueType: "percentage" },
	special_forces_cap: { valueType: "percentage" },
	supply_node_range: { valueType: "percentage" },
	critical_receive_chance: { valueType: "percentage" },
	cas_damage_reduction: { valueType: "percentage" },
	offence: { valueType: "percentage" },
	defence: { valueType: "percentage" },
	attack_bonus_against: { valueType: "percentage" },
	defense_bonus_against: { valueType: "percentage" },
	breakthrough_bonus_against: { valueType: "percentage" },
	land_night_attack: { valueType: "percentage" },
	terrain_penalty_reduction: { valueType: "percentage" },
	air_superiority_bonus_in_combat: { valueType: "percentage" },
	paratrooper_aa_defense: { valueType: "percentage" },
	invasion_preparation: { valueType: "percentage" },
	minimum_training_level: { valueType: "percentage" },
	casualty_trickleback: { valueType: "percentage" },
	equipment_capture: { valueType: "percentage" },
	fortification_damage: { valueType: "percentage" },
	fortification_collateral_chance: { valueType: "percentage" },
	winter_attrition: { valueType: "percentage" },
	heat_attrition: { valueType: "percentage" },
	enemy_attrition: { valueType: "percentage" },
	automatic_grant_medal_chance: { valueType: "percentage" },
	unit_medal_effectiveness: { valueType: "percentage" },
	field_officer_promotion_penalty: { valueType: "percentage" },
	army_experience_from_volunteers: { valueType: "percentage" },
	// Naval.
	naval_coordination: { valueType: "percentage" },
	naval_detection: { valueType: "percentage" },
	naval_hit_chance: { valueType: "percentage" },
	naval_retreat_chance: { valueType: "percentage" },
	naval_retreat_speed: { valueType: "percentage" },
	naval_accidents_chance: { valueType: "percentage" },
	naval_invasion_penalty: { valueType: "percentage" },
	naval_invasion_prep_speed: { valueType: "percentage" },
	screening_efficiency: { valueType: "percentage" },
	convoy_escort_efficiency: { valueType: "percentage" },
	convoy_retreat_speed: { valueType: "percentage" },
	amphibious_invasion: { valueType: "percentage" },
	shore_bombardment_bonus: { valueType: "percentage" },
	spotting_chance: { valueType: "percentage" },
	positioning: { valueType: "percentage" },
	night_spotting_chance: { valueType: "percentage" },
	navy_visibility: { valueType: "percentage" },
	navy_weather_penalty: { valueType: "percentage" },
	naval_attrition: { valueType: "percentage" },
	naval_night_attack: { valueType: "percentage" },
	naval_strike: { valueType: "percentage" },
	port_strike: { valueType: "percentage" },
	naval_mine_hit_chance: { valueType: "percentage" },
	naval_mines_effect_reduction: { valueType: "percentage" },
	naval_enemy_retreat_chance: { valueType: "percentage" },
	naval_retreat_chance_after_initial_combat: { valueType: "percentage" },
	naval_retreat_speed_after_initial_combat: { valueType: "percentage" },
	sub_retreat_speed: { valueType: "percentage" },
	ships_at_battle_start: { valueType: "percentage" },
	screening_without_screens: { valueType: "percentage" },
	naval_has_potf_in_combat_attack: { valueType: "percentage" },
	naval_has_potf_in_combat_defense: { valueType: "percentage" },
	navy_casualty_on_hit: { valueType: "percentage" },
	navy_casualty_on_sink: { valueType: "percentage" },
	naval_ship_recovery_chance: { valueType: "percentage" },
	strike_force_movement_org_loss: { valueType: "percentage" },
	amphibious_invasion_defence: { valueType: "percentage" },
	naval_invasion_planning_bonus_speed: { valueType: "percentage" },
	carrier_traffic: { valueType: "percentage" },
	carrier_night_traffic: { valueType: "percentage" },
	carrier_capacity_penalty_reduction: { valueType: "percentage" },
	// Air.
	air_mission_efficiency: { valueType: "percentage" },
	air_superiority_efficiency: { valueType: "percentage" },
	air_intercept_efficiency: { valueType: "percentage" },
	air_cas_efficiency: { valueType: "percentage" },
	fighter_sortie_efficiency: { valueType: "percentage" },
	air_night_penalty: { valueType: "percentage" },
	air_weather_penalty: { valueType: "percentage" },
	air_strategic_bomber_night_penalty: { valueType: "percentage" },
	air_accidents: { valueType: "percentage" },
	air_detection: { valueType: "percentage" },
	air_escort_efficiency: { valueType: "percentage" },
	air_nav_efficiency: { valueType: "percentage" },
	air_bombing_targetting: { valueType: "percentage" },
	sortie_efficiency: { valueType: "percentage" },
	strategic_bomb_visibility: { valueType: "percentage" },
	// Counted in divisions, so the two decimals a fraction would want are noise.
	send_volunteer_size: { valueType: "number", precision: 0 },
};

// Words in a key that mean a smaller number is the better outcome, so the sign alone would colour it
// backwards. Audited, like builtinOverrides, over the base game's documentation and Millennium Dawn.
// A production_cost_max_ key is a limit on what we may build, so more is better there.
const lowerIsBetterWords =
	/(^|_)(accidents|attrition|consumption|cooldown|cost(?!_max_)|loss|penalt(y|ies)(?!_reduction)|required|requirement|risk|tension|time|upkeep|visibility)(_|$)/;

// Modifiers one of those words describes from the other side: the enemy pays it, or a partner pays us.
const higherIsBetterKeys = new Set([
	"enemy_attrition",
	"enemy_truck_attrition_factor",
	"enemy_justify_war_goal_time",
	"enemy_declare_war_tension",
	"enemy_operative_forced_into_hiding_time_factor",
	"enemy_operative_harmed_time_factor",
	"generate_wargoal_tension_against",
	"naval_enemy_fleet_size_ratio_penalty_factor",
	"resource_trade_cost_bonus_per_factory",
	"trade_cost_for_target_factor",
]);

// Modifiers where a smaller number is better and no word of the key says so.
const lowerIsBetterKeys = new Set([
	"ai_badass_factor",
	"consumer_goods_factor",
	"consumer_goods_expected_value",
	"civilian_factory_use",
	"embargo_threshold_factor",
	"subjects_autonomy_gain",
	"foreign_subversive_activites",
	// Intelligence we give away, and what happens to our operatives.
	"civilian_intel_to_others",
	"army_intel_to_others",
	"navy_intel_to_others",
	"airforce_intel_to_others",
	"own_operative_capture_chance_factor",
	"own_operative_detection_chance",
	"own_operative_detection_chance_factor",
	"own_operative_intel_extraction_rate",
	// Land.
	"minimum_training_level",
	"combat_width_factor",
	"planning_decay_rate_factor",
	"invasion_preparation",
	"out_of_supply_factor",
	"special_forces_out_of_supply_factor",
	"paratrooper_weight_factor",
	"wounded_chance_factor",
	"reassignment_duration_factor",
	"enemy_army_speed_factor",
	"enemy_army_bonus_air_superiority_factor",
	// Naval. carrier_capacity_penalty_reduction is the penalty for overcrowding, whatever its name says.
	"critical_receive_chance",
	"naval_critical_effect_factor",
	"naval_mine_hit_chance",
	"naval_enemy_retreat_chance",
	"naval_torpedo_reveal_chance_factor",
	"navy_casualty_on_hit",
	"navy_casualty_on_sink",
	"carrier_capacity_penalty_reduction",
	"carrier_sortie_hours_delay",
	// Damage done to us, or to what we hope to take.
	"industry_air_damage_factor",
	"tech_air_damage_factor",
	"shore_bombardment_collateral_damage_factor",
	// Resistance in the states we occupy. The _on_our_occupied_states ones work against whoever
	// occupies ours, so for them more is better and the sign rule already reads the right way --
	// except what helps the occupier.
	"resistance_target",
	"resistance_growth",
	"resistance_activity",
	"resistance_damage_to_garrison",
	"resistance_garrison_penetration_chance",
	"resistance_decay_on_our_occupied_states",
	"compliance_growth_on_our_occupied_states",
]);

const modifierFormatFilesSetting = "mdHoi4Utilities.modifierFormatFiles";

async function listDefinitionDirectoryFiles(): Promise<string[]> {
	try {
		return (await listFilesFromModOrHOI4(modifierDefinitionsDir))
			.filter((file) => file.toLowerCase().endsWith(".txt"))
			.map((file) => `${modifierDefinitionsDir}/${file}`);
	} catch (e) {
		// A workspace with no modifier_definitions folder at all is normal, not an error: every
		// modifier then falls back to the heuristic.
		debug("No modifier definitions to read", e);
		return [];
	}
}

/**
 * The mod's format files, in order: what the modifierFormatFiles setting names, then what the
 * working mod's (and its parent mods') descriptors name in `modifier_format_files`. An entry that is
 * not a .txt file is a folder scanned for them. An entry that names nothing is reported, naming
 * where it was configured, and skipped.
 */
async function listModifierFormatFiles() {
	const configured = [
		...(getConfiguration().modifierFormatFiles ?? []).map((entry) => ({ entry, source: modifierFormatFilesSetting })),
		...(await getDescriptorModifierFormatFiles()).map((entry) => ({ entry, source: "modifier_format_files in the .mod file" })),
	];
	const files: string[] = [];
	const folders: string[] = [];
	for (const { entry, source } of configured) {
		if (typeof entry !== "string" || entry.trim() === "") {
			continue;
		}
		const path = entry.trim().replace(/\\+/g, "/").replace(/\/+$/, "");
		if (path.toLowerCase().endsWith(".txt")) {
			if (await getFilePathFromModOrHOI4(path)) {
				files.push(path);
			} else {
				Logger.warn(`${source}: "${entry}" is not in the mod, its parent mods or the game install -- check the path`);
			}
			continue;
		}

		// Even an empty folder must refresh the preview when its first format file appears.
		if (path) {
			folders.push(`${path}/*`);
		}
		let found: string[] = [];
		try {
			found = (await listFilesFromModOrHOI4(path))
				.filter((file) => file.toLowerCase().endsWith(".txt"))
				.map((file) => `${path}/${file}`);
		} catch (e) {
			debug(`Cannot list modifier format folder ${path}`, e);
		}
		if (found.length === 0) {
			Logger.warn(`${source}: "${entry}" contains no .txt files in the mod, its parent mods or the game install -- check the path`);
		}
		files.push(...found);
	}
	return { files: uniq(files), folders };
}

/**
 * Reads every `common/modifier_definitions` file the mod and the game between them provide, then the
 * mod's format files. A mod file with the same modifier as the game's wins, because
 * listFilesFromModOrHOI4 lists the mod's copy and the later assignment overwrites. A format file
 * entry changes only the fields it writes, over whatever the modifier would otherwise resolve to.
 *
 * The result is shared between callers and must not be modified. It is kept until one of the files
 * it was read from changes, or the files the settings, the .mod file and the folders name do, so a
 * previewer opened beside another one parses nothing. A rebuild parses the files without the shared
 * parse cache, which would otherwise lose what other previews had cached to trees nothing reads again.
 */
export async function loadModifierDefinitions(): Promise<LoadedModifierDefinitions> {
	const [definitionFiles, formats] = await Promise.all([
		listDefinitionDirectoryFiles(),
		listModifierFormatFiles(),
	]);
	const key: ModifierSourcesKey = [definitionFiles, formats.files, formats.folders];
	return modifierDefinitionsCache.get(JSON.stringify(key));
}

interface LoadedModifierDefinitions {
	definitions: ModifierDefinitions;
	files: string[];
}

type ModifierSourcesKey = [definitionFiles: string[], formatFiles: string[], formatFolders: string[]];

// The key is the resolved list of what to read, so a changed setting or a file created in a format
// folder is a different request; the expiry token covers an edit to one of the files. Checked on
// every get (`nonExpireLife: 0`) because the default would serve the old text for 200 ms after the
// last read. The folders are in the key only: they are watched, not read.
const modifierDefinitionsCache = new PromiseCache<LoadedModifierDefinitions>({
	factory: (key) => readModifierDefinitionFiles(JSON.parse(key) as ModifierSourcesKey),
	expireWhenChange: (key) => {
		const [definitionFiles, formatFiles] = JSON.parse(key) as ModifierSourcesKey;
		return hoiFilesExpiryToken([...definitionFiles, ...formatFiles]);
	},
	nonExpireLife: 0,
	life: 60 * 1000,
	maxSize: 1,
});

async function readModifierDefinitionFiles(
	[definitionFiles, formatFiles, formatFolders]: ModifierSourcesKey,
): Promise<LoadedModifierDefinitions> {
	const definitions: ModifierDefinitions = {};

	for (const path of definitionFiles) {
		try {
			const node = await parseHoi4FileUncached(path);
			Object.assign(definitions, readModifierDefinitions(node));
		} catch (e) {
			// One unparseable file must not cost the preview every other definition.
			debug(`Failed to read modifier definitions from ${path}`, e);
		}
	}

	for (const path of formatFiles) {
		try {
			const node = await parseHoi4FileUncached(path);
			for (const [key, format] of Object.entries(readModifierFormats(node))) {
				definitions[key] = { ...resolveDefinition(key, definitions), ...format };
			}
		} catch (e) {
			debug(`Failed to read modifier formats from ${path}`, e);
		}
	}

	// Keep failed parses in the dependencies so fixing the file triggers a reload.
	return { definitions, files: uniq([...definitionFiles, ...formatFiles, ...formatFolders]) };
}

export function readModifierDefinitions(node: Node): ModifierDefinitions {
	const result: ModifierDefinitions = {};
	for (const [key, format] of Object.entries(readModifierFormats(node))) {
		result[key] = {
			valueType: "number",
			precision: 2,
			colorType: "bad",
			postfix: "none",
			...format,
		};
	}
	return result;
}

/**
 * The fields each block of a `common/modifier_definitions`-style file writes, and only those: a field
 * left out, or given a value the game does not accept, is absent rather than defaulted.
 */
export function readModifierFormats(node: Node): Record<string, Partial<ModifierDefinition>> {
	const result: Record<string, Partial<ModifierDefinition>> = {};
	if (!Array.isArray(node.value)) {
		return result;
	}

	for (const child of node.value) {
		if (!child.name || !Array.isArray(child.value)) {
			continue;
		}

		const definition: Partial<ModifierDefinition> = {};

		for (const field of child.value) {
			const name = field.name?.toLowerCase();
			const value = symbolOf(field.value);
			if (!name || value === undefined) {
				continue;
			}

			switch (name) {
				case "value_type":
					if (
						value === "number" ||
						value === "percentage" ||
						value === "percentage_in_hundred" ||
						value === "yes_no"
					) {
						definition.valueType = value;
					}
					break;
				case "precision": {
					const precision = Number(value);
					if (Number.isFinite(precision)) {
						definition.precision = precision;
					}
					break;
				}
				case "color_type":
					if (value === "good" || value === "bad" || value === "neutral") {
						definition.colorType = value;
					}
					break;
				case "postfix":
					if (value === "none" || value === "days" || value === "hours" || value === "daily") {
						definition.postfix = value;
					}
					break;
			}
		}

		result[child.name] = definition;
	}

	return result;
}

/**
 * The formatting rule for one modifier: the definition the mod wrote if there is one, otherwise the
 * guess described at the top of this file.
 */
export function resolveDefinition(
	key: string,
	definitions: ModifierDefinitions,
): ModifierDefinition {
	const defined = definitions[key];
	if (defined) {
		return defined;
	}

	// Millennium Dawn also writes `army_org_Factor`, and the _factor is not always last:
	// `recon_factor_while_entrenched`.
	const id = key.toLowerCase();
	const guessed: ModifierDefinition = {
		valueType: /_factor(_|$)/.test(id) ? "percentage" : "number",
		precision: 2,
		colorType: "neutral",
		postfix: "none",
	};

	return { ...guessed, ...builtinOverrides[id] };
}

/**
 * The two localisation conventions, tried in order. Falls back to the key made readable, so a
 * modifier nothing localises still says something rather than showing a raw token.
 */
async function localiseModifierName(key: string): Promise<string> {
	if (!getFlags().localisationIndex) {
		return key;
	}

	const upper = `MODIFIER_${key.toUpperCase()}`;
	const fromUpper = await getLocalisedTextQuick(upper);
	if (fromUpper && fromUpper !== upper) {
		return fromUpper;
	}

	const fromKey = await getLocalisedTextQuick(key);
	if (fromKey && fromKey !== key) {
		return fromKey;
	}

	return key;
}

export function humaniseKey(key: string): string {
	return key
		.replace(/_/g, " ")
		.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Formats one modifier's value. Exported on its own so the tests can pin the numbers without
 * standing up a localisation index.
 */
export function formatModifierValue(
	value: number | string | boolean,
	definition: ModifierDefinition,
): string {
	if (typeof value === "boolean") {
		return value ? "yes" : "no";
	}

	// A `@constant` or a variable: there is no number to scale, so it is shown as written.
	if (typeof value === "string") {
		return value;
	}

	if (definition.valueType === "yes_no") {
		return value !== 0 ? "yes" : "no";
	}

	const scaled =
		definition.valueType === "percentage"
			? value * 100
			: definition.valueType === "percentage_in_hundred"
				? value
				: value;
	const suffix =
		definition.valueType === "percentage" || definition.valueType === "percentage_in_hundred"
			? "%"
			: postfixText(definition.postfix);

	const precision = Math.max(0, Math.min(10, definition.precision));
	const sign = scaled > 0 ? "+" : "";
	return `${sign}${trimZeroes(scaled.toFixed(precision))}${suffix}`;
}

function postfixText(postfix: ModifierDefinition["postfix"]): string {
	switch (postfix) {
		case "days":
			return " days";
		case "hours":
			return " hours";
		case "daily":
			return " daily";
		default:
			return "";
	}
}

// 0.10 reads as 0.1 and 2.00 as 2, but 0 stays 0 rather than becoming "".
function trimZeroes(text: string): string {
	if (!text.includes(".")) {
		return text;
	}
	return text.replace(/\.?0+$/, "");
}

export function toneFor(
	key: string,
	value: number | string | boolean,
	definition: ModifierDefinition,
	fromDefinitions: boolean,
): ModifierTone {
	if (typeof value !== "number" || value === 0) {
		return "neutral";
	}

	// A mod that wrote color_type meant it: it says which direction is good, and the sign then says
	// whether this value goes that way.
	if (fromDefinitions && definition.colorType !== "neutral") {
		const goodDirection = definition.colorType === "good" ? 1 : -1;
		return Math.sign(value) === goodDirection ? "good" : "bad";
	}

	const id = key.toLowerCase();
	const lowerIsBetter =
		lowerIsBetterKeys.has(id) || (lowerIsBetterWords.test(id) && !higherIsBetterKeys.has(id));
	const positiveIsGood = !lowerIsBetter;
	return value > 0 === positiveIsGood ? "good" : "bad";
}

/**
 * Formats a whole block of modifiers into the lines the webview draws. Order follows the file, so
 * the payload stays deterministic.
 */
export async function formatModifiers(
	pairs: ModifierPair[],
	definitions: ModifierDefinitions,
): Promise<ModifierLine[]> {
	return Promise.all(
		pairs.map((pair) => formatPair(pair, resolveDefinition(pair.key, definitions), definitions[pair.key] !== undefined)),
	);
}

/**
 * An `equipment_bonus` block is not a list of modifiers: its keys are equipment stats, and its values
 * are always factors, so `build_cost_ic = -0.05` reads as -5% however the key is spelled.
 */
export async function formatEquipmentBonuses(
	pairs: ModifierPair[],
): Promise<ModifierLine[]> {
	const definition: ModifierDefinition = {
		valueType: "percentage",
		precision: 2,
		colorType: "neutral",
		postfix: "none",
	};

	return Promise.all(pairs.map((pair) => formatPair(pair, definition, false)));
}

async function formatPair(
	{ key, value }: ModifierPair,
	definition: ModifierDefinition,
	fromDefinitions: boolean,
): Promise<ModifierLine> {
	const localised = await localiseModifierName(key);
	return {
		key,
		name: localised === key ? humaniseKey(key) : localised,
		value: formatModifierValue(value, definition),
		tone: toneFor(key, value, definition, fromDefinitions),
	};
}

/**
 * A `research_bonus` block is not a list of modifiers: its keys are research categories, and its
 * values are always factors, so `CAT_fuel_oil = 0.05` reads as +5% however the key is spelled.
 *
 * The names follow the categories' own convention too -- a category is localised under its bare
 * token, `CAT_fuel_oil` and `armor` alike -- so the MODIFIER_ lookup does not apply here and is not
 * tried.
 */
export async function formatResearchBonuses(
	pairs: ModifierPair[],
): Promise<ModifierLine[]> {
	const definition: ModifierDefinition = {
		valueType: "percentage",
		precision: 2,
		colorType: "good",
		postfix: "none",
	};

	return Promise.all(
		pairs.map(async ({ key, value }) => {
			const localised = getFlags().localisationIndex ? await getLocalisedTextQuick(key) : undefined;
			return {
				key,
				name: localised && localised !== key ? localised : humaniseKey(key),
				value: formatModifierValue(value, definition),
				// More research speed is better, whatever the category.
				tone: toneFor(key, value, definition, true),
			};
		}),
	);
}

function symbolOf(value: Node["value"]): string | undefined {
	if (typeof value === "string") {
		return value;
	}
	if (typeof value === "number") {
		return value.toString();
	}
	if (isSymbolNode(value)) {
		return value.name;
	}
	return undefined;
}
