import * as assert from "assert";
import type { MapItemMessage, Province, State, WorldMapData, WorldMapWarning } from "../../../../../previewdef/worldmap/definitions";
import { buildWorldMapChangeMessages } from "../../../../../previewdef/worldmap/worldmapchanges";
import { sortItems } from "../../../../../previewdef/worldmap/loader/common";
import {
	fillRegions,
	RegionKind,
	sortRegionItems,
} from "../../../../../previewdef/worldmap/loader/regionloader";

const kind: RegionKind = {
	sourceType: "state",
	idTooLarge: [
		"worldmap.warnings.stateidtoolarge",
		"Max state id is too large: {0}",
	],
	idConflict: [
		"worldmap.warnings.stateidconflict",
		"There're more than one states using state id {0}.",
	],
	invalidId: [
		"worldmap.warnings.stateidinvalid",
		"State has an invalid id: {0}.",
	],
	notExist: [
		"worldmap.warnings.statenotexist",
		"State with id {0} doesn't exist.",
	],
	subRegionNotExist: [
		"worldmap.warnings.stateprovincenotexist",
		"Province {0} used in state {1} doesn't exist.",
	],
	noValidSubRegions: [
		"worldmap.warnings.statenovalidprovinces",
		"State {0} doesn't have valid provinces.",
	],
};

const zone = (x: number, y: number): { x: number; y: number; w: number; h: number } => ({
	x,
	y,
	w: 1,
	h: 1,
});

function province(id: number, x: number, y: number): Province {
	return {
		id,
		color: id,
		type: "land",
		coastal: false,
		terrain: "",
		continent: 1,
		boundingBox: zone(x, y),
		centerOfMass: { x, y },
		mass: 1,
		coverZones: [x, y, 1, 1],
		edges: [],
	};
}

type StateFileItem = Omit<State, "boundingBox" | "centerOfMass" | "mass">;

function regionItem(
	id: number,
	provinces: number[],
	file = `history/states/${id}.txt`,
): StateFileItem {
	return {
		id,
		file,
		provinces,
		token: null,
		name: "",
		manpower: 0,
		category: "",
		owner: undefined,
		cores: [],
		impassable: false,
		impassableIgnoredLinks: [],
		victoryPoints: {},
		resources: {},
	};
}

describe("previewdef/worldmap/loader/regionloader malformed region ids", () => {
	it("displaces a fractional id with a warning and the region pipeline still fills it", () => {
		const valid = regionItem(1, [1]);
		const fractional = regionItem(1.5, [2], "history/states/fractional.txt");
		const warnings: WorldMapWarning[] = [];

		const { sorted, badId } = sortRegionItems(
			[valid, fractional],
			kind,
			warnings,
		);
		assert.strictEqual(badId, -2);
		assert.deepStrictEqual(warnings, [
			{
				source: [{ type: "state", id: -1 }],
				relatedFiles: ["history/states/fractional.txt"],
				text: "State has an invalid id: 1.5.",
			},
		]);

		const { filled, badCount } = fillRegions(
			sorted,
			badId,
			"provinces",
			[undefined, province(1, 0, 0), province(2, 1, 1)],
			100,
			kind,
			warnings,
		);
		assert.strictEqual(badCount, 1);
		assert.strictEqual(filled[1]?.id, 1);
		assert.strictEqual(filled[-1]?.id, -1);
		assert.notStrictEqual(filled[1], valid);
		assert.notStrictEqual(filled[-1], fractional);
		assert.strictEqual("boundingBox" in valid, false);
		assert.strictEqual(fractional.id, 1.5);
	});

	it("displaces a malformed negative id instead of letting it silently leave the pipeline", () => {
		const negative = regionItem(-7, [1], "history/states/negative.txt");
		const warnings: WorldMapWarning[] = [];

		const { sorted, badId } = sortRegionItems([negative], kind, warnings);
		assert.strictEqual(badId, -2);
		assert.deepStrictEqual(warnings, [
			{
				source: [{ type: "state", id: -1 }],
				relatedFiles: ["history/states/negative.txt"],
				text: "State has an invalid id: -7.",
			},
		]);

		const { filled, badCount } = fillRegions(
			sorted,
			badId,
			"provinces",
			[undefined, province(1, 0, 0)],
			100,
			kind,
			warnings,
		);
		assert.strictEqual(badCount, 1);
		assert.strictEqual(filled[-1]?.id, -1);
		assert.notStrictEqual(filled[-1], negative);
		assert.strictEqual(negative.id, -7);
	});

	it("reports a NaN id like any other nonnumeric one", () => {
		const invalid = regionItem(NaN, [], "history/states/invalid.txt");
		const warnings: WorldMapWarning[] = [];

		const { sorted, badId } = sortRegionItems([invalid], kind, warnings);
		assert.strictEqual(sorted.length, 1);
		assert.strictEqual(sorted[-1]?.id, -1);
		assert.notStrictEqual(sorted[-1], invalid);
		assert.strictEqual(badId, -2);
		assert.deepStrictEqual(
			warnings.map((warning) => warning.text),
			["State has an invalid id: NaN."],
		);
	});

	it("keeps gap and conflict warnings working alongside the invalid-id path", () => {
		const first = regionItem(1, [1]);
		const third = regionItem(3, [1]);
		const duplicate = regionItem(1, [1], "history/states/dup.txt");
		const fractional = regionItem(2.5, [1], "history/states/frac.txt");
		const warnings: WorldMapWarning[] = [];

		const { sorted, badId } = sortRegionItems(
			[first, third, duplicate, fractional],
			kind,
			warnings,
		);
		assert.strictEqual(badId, -3);
		assert.deepStrictEqual(
			warnings.map((warning) => warning.text),
			[
				"There're more than one states using state id 1.",
				"State has an invalid id: 2.5.",
				"State with id 2 doesn't exist.",
			],
		);
		assert.deepStrictEqual(sorted[1], duplicate);
		assert.deepStrictEqual(sorted[3], third);
		assert.strictEqual(sorted[1]?.id, 1);
		assert.strictEqual(sorted[3]?.id, 3);
		assert.strictEqual(first.id, 1);
		assert.strictEqual(duplicate.id, 1);
		assert.strictEqual(third.id, 3);
		assert.strictEqual(sorted[-1]?.id, -1);
		assert.strictEqual(sorted[-2]?.id, -2);
		assert.notStrictEqual(sorted[-1], first);
		assert.notStrictEqual(sorted[-2], fractional);

		// The displaced row also survives through sortItems' own bad-id bookkeeping.
		const reRun = sortItems([regionItem(-1, [1]), regionItem(2.5, [1], "f.txt")], 10, () => {}, () => {}, () => {});
		assert.strictEqual(reRun.badId, -3);
		assert.strictEqual(reRun.sorted[-1]!.id, -1);
		assert.strictEqual(reRun.sorted[-2]!.id, -2);
	});
});

describe("previewdef/worldmap/loader regionloader diff after a province edit", () => {
	function worldMap(
		states: WorldMapData["states"],
		provinces: (Province | undefined)[],
	): WorldMapData {
		return {
			width: 100,
			height: 100,
			provinces,
			states,
			countries: [],
			strategicRegions: [],
			supplyAreas: [],
			railways: [],
			supplyNodes: [],
			provincesCount: provinces.length,
			statesCount: states.length,
			countriesCount: 0,
			strategicRegionsCount: 0,
			supplyAreasCount: 0,
			railwaysCount: 0,
			supplyNodesCount: 0,
			badProvincesCount: 0,
			badStatesCount: 0,
			badStrategicRegionsCount: 0,
			badSupplyAreasCount: 0,
			continents: [""],
			terrains: [],
			resources: [],
			rivers: [],
			warnings: [],
		};
	}

	it("sends a states change when a province moves while the state file is unchanged", async () => {
		// The parsed state object is reused from the file loader cache on the second load.
		const cachedStateFile = regionItem(1, [1]);

		function loadState(provinces: (Province | undefined)[]) {
			const warnings: WorldMapWarning[] = [];
			const { sorted, badId } = sortRegionItems([cachedStateFile], kind, warnings);
			const { filled, badCount } = fillRegions(sorted, badId, "provinces", provinces, 100, kind, warnings);
			return { states: filled, badCount };
		}

		const originProvince = province(1, 0, 0);
		const firstProvinces = [undefined, originProvince];
		const first = loadState(firstProvinces);
		const cachedMap = worldMap(first.states, firstProvinces);

		const movedProvince = province(1, 5, 5);
		const secondProvinces = [undefined, movedProvince];
		const second = loadState(secondProvinces);
		const changedMap = worldMap(second.states, secondProvinces);

		assert.strictEqual("boundingBox" in cachedStateFile, false);
		assert.notStrictEqual(cachedMap.states[1], changedMap.states[1]);
		assert.deepStrictEqual(cachedMap.states[1]?.boundingBox, { x: 0, y: 0, w: 1, h: 1 });
		assert.deepStrictEqual(changedMap.states[1]?.boundingBox, { x: 5, y: 5, w: 1, h: 1 });

		const messages = await buildWorldMapChangeMessages(cachedMap, changedMap);
		assert.ok(messages, "the diff should be sendable as delta messages");
		const statesMessage = messages.find(
			(message): message is MapItemMessage => message.command === "states",
		);
		assert.ok(statesMessage, "the states change must be sent");
		assert.strictEqual(statesMessage.start, 1);
		assert.strictEqual(statesMessage.end, 2);
		assert.strictEqual(statesMessage.data, JSON.stringify([changedMap.states[1]]));
	});
});
