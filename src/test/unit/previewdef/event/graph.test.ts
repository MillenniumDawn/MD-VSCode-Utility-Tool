import * as assert from "assert";
import flatten from "lodash/flatten";
import { conditionToString } from "../../../../hoiformat/condition";
import { arrayToMap } from "../../../../util/common";
import { handOver } from "../../host";
import { eventsToGraph, buildEventGraphPayload } from "../../../../previewdef/event/graph";
import { getEvents } from "../../../../previewdef/event/schema";
import { EventGraphPayload } from "../../../../previewdef/event/payload";
import { parse } from "../../hoi";

// The settings the graph builder reads. With the localisation index off, keys resolve to
// themselves and no index is built.
const editor = {
	workspace: { getConfiguration: () => ({}) },
};

// The real pipeline, from an events file to the payload the webview lays out. The immediate block
// is where a random/while call most often sits, and without an option card it is the only place
// those calls surface.
function payloadOf(immediateBlock: string): Promise<EventGraphPayload> {
	return eventPayload(`
		country_event = {
			id = test.1
			title = test.1.t
			is_triggered_only = yes
			immediate = { ${immediateBlock} }
		}
		country_event = { id = test.2 title = test.2.t is_triggered_only = yes }
	`);
}

function eventPayload(source: string): Promise<EventGraphPayload> {
	handOver(editor);
	const events = getEvents(parse(`add_namespace = test\n${source}`), "test.txt");
	const eventIdToEvent = arrayToMap(
		flatten(Object.values(events.eventItemsByNamespace)),
		"id",
	);
	return buildEventGraphPayload(eventsToGraph(eventIdToEvent, ["test"]), {
		events,
		mainNamespaces: ["test"],
		gfxFiles: [],
		localizationDict: {},
	});
}

describe("previewdef/event/graph payload", () => {
	it("keeps callers distinct until they pass the deepest FROM, including through option cards", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1 immediate = {
				USA = { country_event = test.2 }
				GER = { country_event = test.2 }
			} }
			country_event = { id = test.2 immediate = { FRA = { country_event = test.3 } } }
			country_event = { id = test.3 immediate = { ENG = { country_event = test.4 } } }
			country_event = { id = test.4 option = {
				name = test.pick
				From.FROM = { country_event = test.back }
				ITA = { country_event = test.5 }
			} }
			country_event = { id = test.5 after = { FROM.FROM = { country_event = test.end } } }
		`);
		const scopes = (id: string) => payload.nodes.flatMap(n => n.kind !== "option" && n.eventId === id ? [n.scope] : []);
		assert.deepStrictEqual(scopes("test.4"), ["ENG", "ENG"]);
		assert.deepStrictEqual(scopes("test.back"), ["USA", "GER"]);
		assert.deepStrictEqual(scopes("test.5"), ["ITA"]);
		assert.deepStrictEqual(scopes("test.end"), ["FRA"]);
	});

	it("extends the original scope when a FROM chain reaches past the root", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1 immediate = {
				FROM.FROM.FROM = { country_event = test.missing }
				USA = { country_event = test.2 }
			} }
			country_event = { id = test.2 immediate = { FROM.FROM.FROM = { country_event = test.missing } } }
		`);
		assert.deepStrictEqual(payload.nodes.flatMap(n => n.kind === "unresolved" ? [n.scope] : []), [
			"FROM.FROM.FROM", "FROM.FROM",
		]);
	});

	it("carries the chance of an immediate random onto the call and its effects", async () => {
		const payload = await payloadOf('random = { chance = 5 country_event = { id = test.2 } }');

		const calls = payload.edges.filter(e => !e.structural);
		assert.deepStrictEqual(
			calls.map(e => ({ source: e.source, scope: e.scope, chances: e.chances, repeated: e.repeated, condition: e.condition })),
			[{ source: "immediate", scope: "", chances: [5], repeated: undefined, condition: true }],
		);

		const event = payload.nodes.find(n => n.kind === "event")!;
		const effects = payload.effectBlocks[event.effectsRef!]!;
		assert.deepStrictEqual(effects.map(e => e.kind), ["chance"]);
	});

	it("keeps nested chances distinct on final payload edges", async () => {
		const payload = await payloadOf(`
			random = {
				chance = 50
				random = { chance = 80 country_event = { id = test.2 } }
				random = { chance = 30 country_event = { id = test.2 } }
			}
		`);
		assert.deepStrictEqual(payload.edges.filter(e => !e.structural).map(e => e.chances), [[50, 80], [50, 30]]);
	});

	it("carries a repeated immediate while onto the call, guarded by its limit", async () => {
		const payload = await payloadOf('while = { limit = { has_war = yes } country_event = { id = test.2 } }');

		const calls = payload.edges.filter(e => !e.structural);
		assert.deepStrictEqual(
			calls.map(e => ({ source: e.source, chances: e.chances, repeated: e.repeated })),
			[{ source: "immediate", chances: undefined, repeated: true }],
		);
		assert.strictEqual(
			calls.every(e => conditionToString(e.condition).includes("has_war = yes")),
			true,
			`expected the limit on the call, got ${calls.map(e => conditionToString(e.condition))[0]}`,
		);

		const event = payload.nodes.find(n => n.kind === "event")!;
		const effects = payload.effectBlocks[event.effectsRef!]!;
		assert.deepStrictEqual(effects.map(e => e.kind), ["while"]);
	});
});

// `{event_target}` names the unwritten scope on the host. None of it may reach the webview.
describe("previewdef/event/graph payload scope names", () => {
	const leaked = /\{event_target\}|EVENT_TARGET/;

	const eventNodes = (payload: EventGraphPayload, eventId: string) =>
		payload.nodes.flatMap(n => n.kind === "event" && n.eventId === eventId ? [n] : []);
	const calls = (payload: EventGraphPayload) =>
		payload.edges.filter(e => !e.structural).map(e => [e.scope, conditionToString(e.condition)]);

	it("shows event and option triggers bare, with no scope badge", async () => {
		const payload = await eventPayload(`
			country_event = {
				id = test.1
				title = test.1.t
				trigger = { tag = GER }
				option = {
					name = test.1.a
					trigger = { has_war = no }
				}
			}
		`);

		const [event] = eventNodes(payload, "test.1");
		const option = payload.nodes.find(n => n.kind === "option")!;
		assert.strictEqual(conditionToString(event!.trigger), "tag = GER");
		assert.strictEqual(conditionToString(option.trigger), "has_war = no");
		assert.strictEqual(event!.scope, "");
	});

	it("keeps the written part of a nested scope, and an event target the file names", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1
				trigger = {
					overlord = { has_war = yes }
					event_target:my_target = { tag = SOV overlord = { tag = POL } }
				}
				immediate = {
					overlord = { country_event = test.2 }
					var:x = { country_event = test.3 }
					event_target:my_target = { country_event = test.4 add_stability = 0.1 }
				}
			}
			country_event = { id = test.2 }
			country_event = { id = test.3 }
			country_event = { id = test.4 }
		`);

		const [event] = eventNodes(payload, "test.1");
		assert.strictEqual(
			conditionToString(event!.trigger),
			"and([overlord]has_war = yes, and([{event_target:my_target}]tag = SOV, [{event_target:my_target}.overlord]tag = POL))",
		);
		assert.deepStrictEqual(calls(payload).map(([scope]) => scope), ["overlord", "{var:x}", "{event_target:my_target}"]);
		assert.deepStrictEqual(
			["test.2", "test.3", "test.4"].map(id => eventNodes(payload, id)[0]!.scope),
			["overlord", "{var:x}", "{event_target:my_target}"],
		);
		assert.deepStrictEqual(
			payload.effectBlocks[event!.effectsRef!]!.flatMap(e => e.kind === "line" ? [e.scopeName] : []),
			["overlord", "{var:x}", "{event_target:my_target}", "{event_target:my_target}"],
		);
	});

	it("strips the conditions of if and else_if branches, on arrows and in effects", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1 option = {
				name = test.1.a
				if = { limit = { has_war = yes } country_event = test.2 }
				else_if = { limit = { is_subject = yes } country_event = test.3 }
			} }
			country_event = { id = test.2 }
			country_event = { id = test.3 }
		`);

		const conditions = calls(payload).map(([, condition]) => condition);
		assert.deepStrictEqual(conditions, ["has_war = yes", "and(ornot(has_war = yes), is_subject = yes)"]);
		const option = payload.nodes.find(n => n.kind === "option")!;
		assert.deepStrictEqual(
			payload.effectBlocks[option.effectsRef!]!.map(e => e.kind === "group" ? conditionToString(e.condition) : e.kind),
			conditions,
		);
	});

	it("strips effect lines inside every kind of fold", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1 immediate = {
				add_political_power = 50
				if = { limit = { has_war = yes } add_stability = 0.1 }
				random = { chance = 5 add_war_support = 0.1 }
				random_list = { 50 = { add_manpower = 1 } 50 = { overlord = { add_manpower = 2 } } }
				while = { limit = { has_war = no } army_experience = 1 }
			} }
		`);

		const [event] = eventNodes(payload, "test.1");
		const effects = payload.effectBlocks[event!.effectsRef!]!;
		assert.deepStrictEqual(effects.map(e => e.kind), ["line", "group", "chance", "choice", "while"]);
		assert.deepStrictEqual(effects[0], { kind: "line", scopeName: "", content: "add_political_power = 50" });
		assert.doesNotMatch(JSON.stringify(payload), leaked);
	});

	it("keeps two scopes of one event as two boxes that share the stripped blocks", async () => {
		const payload = await eventPayload(`
			country_event = { id = test.1 immediate = {
				country_event = test.2
				GER = { country_event = test.2 }
			} }
			country_event = { id = test.2 trigger = { tag = GER } immediate = { add_stability = 0.1 } }
		`);

		const [own, germany] = eventNodes(payload, "test.2");
		assert.deepStrictEqual([own!.scope, germany!.scope], ["", "GER"]);
		assert.strictEqual(own!.trigger, germany!.trigger);
		assert.strictEqual(own!.effectsRef, germany!.effectsRef);
	});
});
