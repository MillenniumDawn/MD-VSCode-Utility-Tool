import { arrayToMap } from "../util/common";
import { Node } from "./hoiparser";
import { variableRegexForScope } from "./schema";

export const countryScope: Scope = { scopeName: "", scopeType: "country" };

export type ScopeType =
	| "country"
	| "state"
	| "leader"
	| "operative"
	| "division"
	| "character"
	| "mio"
	| "purchaseContract"
	| "unknown";

export interface Scope {
	scopeName: string;
	scopeType: ScopeType;
}

export interface ScopeDef {
	name: string;
	from: ScopeType | "*";
	to: ScopeType;
	condition: boolean;
	effect: boolean;
}

/*
 * Hoisted, and tested rather than matched. These were regex literals inside tryMoveScope, which
 * runs once per child node of every condition and effect block: a literal is a fresh RegExp
 * object each time the expression is evaluated, and `.match` allocates a result array on top of
 * that, for answers that are only ever read as booleans.
 *
 * The order they are applied in is deliberate and must not change -- an uppercase three-letter
 * tag has to be recognised as a country before the name reaches the scope table.
 */
const countryTagPattern = /^[A-Z][A-Z0-9]{2}$/;
const characterPattern = /^[A-Z][A-Z0-9]{2}_/;
const mioPattern = /^mio:/;
const stateIdPattern = /^[0-9]+$/;
const prevChainPattern = /^prev(?:\.prev)*$/;
const fromPattern = /^from$/;
const fromChainPattern = /^from(?:\.from)*$/;
const globalScopePrefixPattern = /^(?:[A-Z][A-Z0-9]{2}|\d+)(?:$|\.)/;
const globalKeywordPattern = /^(?:global)(?:$|\.)/;

export function tryMoveScope(
	node: Node,
	scopeStack: Scope[],
	type: "condition" | "effect",
): boolean {
	if (!node.name) {
		return false;
	}

	if (typeof node.value !== "object" || !Array.isArray(node.value)) {
		return false;
	}

	let nodeName = node.name.trim();
	if (countryTagPattern.test(nodeName)) {
		scopeStack.push({
			scopeName: nodeName,
			scopeType: "country",
		});
		return true;
	}

	if (characterPattern.test(nodeName)) {
		scopeStack.push({
			scopeName: nodeName,
			scopeType: "character",
		});
		return true;
	}

	if (mioPattern.test(nodeName)) {
		scopeStack.push({
			scopeName: nodeName.substring(4),
			scopeType: "mio",
		});
		return true;
	}

	if (stateIdPattern.test(nodeName)) {
		scopeStack.push({
			scopeName: nodeName,
			scopeType: "state",
		});
		return true;
	}

	const originalNodeName = nodeName;
	nodeName = nodeName.toLowerCase();
	const currentScope = scopeStack[scopeStack.length - 1] ?? countryScope;
	if (nodeName === "this") {
		scopeStack.push(currentScope);
		return true;
	}

	if (nodeName === "root") {
		scopeStack.push(scopeStack[0] ?? countryScope);
		return true;
	}

	if (prevChainPattern.test(nodeName)) {
		const count = nodeName.split(".").length;
		const scope =
			scopeStack[Math.max(0, scopeStack.length - 1 - count)] ?? countryScope;
		scopeStack.push(scope);
		return true;
	}

	if (fromPattern.test(nodeName) && currentScope?.scopeType === "mio") {
		scopeStack.push({
			scopeName: originalNodeName,
			scopeType: "country",
		});
		return true;
	}

	if (fromChainPattern.test(nodeName)) {
		scopeStack.push({
			scopeName: originalNodeName,
			scopeType: "unknown",
		});
		return true;
	}

	const variableMatch = variableRegexForScope.exec(node.name.trim());
	if (variableMatch) {
		let global = false;
		const prefix = variableMatch.groups?.prefix?.toLowerCase();
		if (prefix === "global_event_target" || prefix === "event_target") {
			global = true;
		} else if (prefix === "var") {
			const scope = variableMatch.groups?.scope;
			if (scope) {
				const scopeLowerCase = scope.toLowerCase();
				global =
					globalScopePrefixPattern.test(scope) ||
					globalKeywordPattern.test(scopeLowerCase);
			}
		}

		scopeStack.push({
			scopeName: global
				? "{" + nodeName + "}"
				: nestedScopeName(currentScope, "{" + nodeName + "}"),
			scopeType: "unknown",
		});
		return true;
	}

	const scopeDef = scopeDefs[nodeName];
	if (
		scopeDef &&
		((type === "condition" && scopeDef.condition) ||
			(type === "effect" && scopeDef.effect))
	) {
		if (scopeDef.from === "*") {
			scopeStack.push({
				scopeName: scopeDef.name,
				scopeType: scopeDef.to,
			});
			return true;
		} else if (
			scopeDef.from === currentScope.scopeType ||
			currentScope.scopeType === "unknown"
		) {
			scopeStack.push({
				scopeName: nestedScopeName(currentScope, scopeDef.name),
				scopeType: scopeDef.to,
			});
			return true;
		}
	}

	return false;
}

// The scope a block starts in often has no name, and `.overlord` would read as if one were missing.
function nestedScopeName(parent: Scope, name: string): string {
	return parent.scopeName === "" ? name : parent.scopeName + "." + name;
}

function scopeDef(
	name: string,
	condition: boolean,
	effect: boolean,
	from: ScopeType | "*",
	to: ScopeType,
): ScopeDef {
	return { name, condition, effect, from, to };
}

export const scopeDefs = arrayToMap(
	[
		scopeDef("all_unit_leader", true, false, "country", "leader"),
		scopeDef("any_unit_leader", true, false, "country", "leader"),
		scopeDef("all_army_leader", true, false, "country", "leader"),
		scopeDef("any_army_leader", true, false, "country", "leader"),
		scopeDef("all_navy_leader", true, false, "country", "leader"),
		scopeDef("any_navy_leader", true, false, "country", "leader"),
		scopeDef("random_unit_leader", false, true, "country", "leader"),
		scopeDef("every_unit_leader", false, true, "country", "leader"),
		scopeDef("random_army_leader", false, true, "country", "leader"),
		scopeDef("every_army_leader", false, true, "country", "leader"),
		scopeDef("random_navy_leader", false, true, "country", "leader"),
		scopeDef("every_navy_leader", false, true, "country", "leader"),
		scopeDef("global_every_army_leader", false, true, "*", "leader"),
		scopeDef("overlord", true, true, "country", "country"),
		scopeDef("faction_leader", true, true, "country", "country"),
		scopeDef("any_country", true, false, "*", "country"),
		scopeDef("any_country_with_original_tag", true, false, "*", "country"),
		scopeDef("any_neighbor_country", true, false, "country", "country"),
		scopeDef(
			"any_home_area_neighbor_country",
			true,
			false,
			"country",
			"country",
		),
		scopeDef("any_guaranteed_country", true, false, "country", "country"),
		scopeDef("any_allied_country", true, false, "country", "country"),
		scopeDef("any_other_country", true, false, "country", "country"),
		scopeDef("any_enemy_country", true, false, "country", "country"),
		scopeDef("any_occupied_country", true, false, "country", "country"),
		scopeDef("all_neighbor_country", true, false, "country", "country"),
		scopeDef("all_country", true, false, "*", "country"),
		scopeDef("all_country_with_original_tag", true, false, "*", "country"),
		scopeDef("all_allied_country", true, false, "country", "country"),
		scopeDef("all_guaranteed_country", true, false, "country", "country"),
		scopeDef("all_enemy_country", true, false, "country", "country"),
		scopeDef("all_occupied_country", true, false, "country", "country"),
		scopeDef("any_state", true, false, "*", "state"),
		scopeDef("any_controlled_state", true, false, "country", "state"),
		scopeDef("any_owned_state", true, false, "country", "state"),
		scopeDef("any_neighbor_state", true, false, "state", "state"),
		scopeDef("all_state", true, false, "*", "state"),
		scopeDef("all_controlled_state", true, false, "country", "state"),
		scopeDef("all_owned_state", true, false, "country", "state"),
		scopeDef("all_neighbor_state", true, false, "state", "state"),
		scopeDef("any_country_with_core", true, false, "state", "country"),
		scopeDef("any_country_division", true, false, "country", "division"),
		scopeDef("any_state_division", true, false, "state", "division"),
		scopeDef("all_subject_countries", true, false, "country", "country"),
		scopeDef("any_subject_country", true, false, "country", "country"),
		scopeDef("all_core_state", true, false, "country", "state"),
		scopeDef("any_core_state", true, false, "country", "state"),
		scopeDef("all_character", true, false, "country", "character"),
		scopeDef("any_character", true, false, "country", "character"),
		scopeDef("every_country", false, true, "*", "country"),
		scopeDef("every_country_with_original_tag", false, true, "*", "country"),
		scopeDef("every_other_country", false, true, "country", "country"),
		scopeDef("every_neighbor_country", false, true, "country", "country"),
		scopeDef("every_enemy_country", false, true, "country", "country"),
		scopeDef("every_occupied_country", false, true, "country", "country"),
		scopeDef("random_country", false, true, "*", "country"),
		scopeDef("random_country_with_original_tag", false, true, "*", "country"),
		scopeDef("random_neighbor_country", false, true, "country", "country"),
		scopeDef("random_enemy_country", false, true, "country", "country"),
		scopeDef("random_occupied_country", false, true, "country", "country"),
		scopeDef("random_state", false, true, "*", "state"),
		scopeDef("random_owned_state", false, true, "country", "state"),
		scopeDef("random_controlled_state", false, true, "country", "state"),
		scopeDef("random_owned_controlled_state", false, true, "country", "state"),
		scopeDef("random_neighbor_state", false, true, "state", "state"),
		scopeDef("every_state", false, true, "*", "state"),
		scopeDef("every_controlled_state", false, true, "country", "state"),
		scopeDef("every_owned_state", false, true, "country", "state"),
		scopeDef("every_neighbor_state", false, true, "state", "state"),
		scopeDef("capital_scope", true, true, "country", "state"),
		scopeDef("owner", false, true, "state", "country"),
		scopeDef("controller", false, true, "state", "country"),
		scopeDef("all_operative_leader", true, false, "country", "operative"),
		scopeDef("any_operative_leader", true, false, "country", "operative"),
		scopeDef("every_operative", false, true, "country", "operative"),
		scopeDef("random_operative", false, true, "country", "operative"),
		scopeDef("every_country_division", false, true, "country", "division"),
		scopeDef("random_country_division", false, true, "country", "division"),
		scopeDef("every_state_division", false, true, "state", "division"),
		scopeDef("random_state_division", false, true, "state", "division"),
		scopeDef("every_possible_country", false, true, "*", "country"),
		scopeDef("every_subject_country", false, true, "country", "country"),
		scopeDef("random_subject_country", false, true, "country", "country"),
		scopeDef("every_core_state", false, true, "country", "state"),
		scopeDef("random_core_state", false, true, "country", "state"),
		scopeDef("every_character", false, true, "country", "character"),
		scopeDef("random_character", false, true, "country", "character"),
		scopeDef(
			"all_military_industrial_organization",
			true,
			false,
			"country",
			"mio",
		),
		scopeDef(
			"any_military_industrial_organization",
			true,
			false,
			"country",
			"mio",
		),
		scopeDef(
			"every_military_industrial_organization",
			false,
			true,
			"country",
			"mio",
		),
		scopeDef(
			"random_military_industrial_organization",
			false,
			true,
			"country",
			"mio",
		),
		scopeDef(
			"all_military_purchase_contract",
			true,
			false,
			"country",
			"purchaseContract",
		),
		scopeDef(
			"any_military_purchase_contract",
			true,
			false,
			"country",
			"purchaseContract",
		),
		scopeDef(
			"every_military_purchase_contract",
			false,
			true,
			"country",
			"purchaseContract",
		),
		scopeDef(
			"random_military_purchase_contract",
			false,
			true,
			"country",
			"purchaseContract",
		),
	],
	"name",
);
