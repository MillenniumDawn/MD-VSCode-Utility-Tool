import { Enum, SchemaDef } from "../../../hoiformat/schema";
import { Token } from "../../../hoiformat/hoiparser";
import { LoadResult, mergeInLoadResult } from "./common";
import {
	RegionFolderLoader,
	RegionKind,
	fillRegions,
	sortRegionItems,
	worldMapFileLoader,
} from "./regionloader";
import {
	WorldMapWarning,
	SupplyArea,
	Region,
	State,
	WorldMapWarningSource,
	Province,
} from "../definitions";
import { readFileFromModOrHOI4AsJson } from "../../../util/fileloader";
import { localize } from "../../../util/i18n";
import { error } from "../../../util/debug";
import { DefaultMapLoader } from "./provincemap";
import { StatesLoader } from "./states";
import { LoaderSession } from "../../../util/loader/loader";
import flatMap from "lodash/flatMap";

interface SupplyAreaFile {
	supply_area: SupplyAreaDefinition[];
}

interface SupplyAreaDefinition {
	id: number;
	name: string;
	value: number;
	states: Enum;
	_token: Token;
}

const supplyAreaFileSchema: SchemaDef<SupplyAreaFile> = {
	supply_area: {
		_innerType: {
			id: "number",
			name: "string",
			value: "number",
			states: "enum",
		},
		_type: "array",
	},
};

const supplyAreaKind: RegionKind = {
	sourceType: "supplyarea",
	idTooLarge: [
		"worldmap.warnings.supplyareaidtoolarge",
		"Max supply area ID is too large: {0}.",
	],
	idConflict: [
		"worldmap.warnings.supplyareaidconflict",
		"There're more than one supply areas using ID {0}.",
	],
	invalidId: [
		"worldmap.warnings.supplyareaidinvalid",
		"Supply area has an invalid id: {0}.",
	],
	notExist: [
		"worldmap.warnings.supplyareanotexist",
		"Supply area with id {0} doesn't exist.",
	],
	subRegionNotExist: [
		"worldmap.warnings.stateinsupplyareanotexist",
		"State {0} used in supply area {1} doesn't exist.",
	],
	noValidSubRegions: [
		"worldmap.warnings.supplyareanovalidstates",
		"Supply area {0} doesn't have valid states.",
	],
};

type SupplyAreasLoaderResult = {
	supplyAreas: SupplyArea[];
	badSupplyAreasCount: number;
};
export class SupplyAreasLoader extends RegionFolderLoader<
	SupplyAreasLoaderResult,
	SupplyAreaNoRegion[]
> {
	constructor(
		private defaultMapLoader: DefaultMapLoader,
		private statesLoader: StatesLoader,
	) {
		super(
			"map/supplyareas",
			worldMapFileLoader("SupplyAreaLoader", loadSupplyArea),
			"SupplyAreasLoader",
			["worldmap.progress.loadingsupplyareas", "Loading supply areas..."],
		);
	}

	protected override dependencyLoaders() {
		return [this.defaultMapLoader, this.statesLoader];
	}

	protected async mergeLoadedFiles(
		fileResults: LoadResult<SupplyAreaNoRegion[]>[],
		session: LoaderSession,
	): Promise<LoadResult<SupplyAreasLoaderResult>> {
		const provinceMap = await this.defaultMapLoader.load(session);
		const stateMap = await this.statesLoader.load(session);

		await this.fireOnProgressEvent(
			localize(
				"worldmap.progress.mapstatetosupplyarea",
				"Mapping states to supply areas...",
			),
		);

		const warnings = mergeInLoadResult(fileResults, "warnings");
		const supplyAreas = flatMap(fileResults, (c) => c.result);

		const { width, provinces } = provinceMap.result;
		const { states } = stateMap.result;

		const { sorted, badId } = sortRegionItems(
			supplyAreas,
			supplyAreaKind,
			warnings,
		);
		const { filled: filledSupplyAreas, badCount: badSupplyAreasCount } =
			fillRegions(
				sorted,
				badId,
				"states",
				states,
				width,
				supplyAreaKind,
				warnings,
			);

		validateStatesInSupplyAreas(
			states,
			filledSupplyAreas,
			provinces,
			badSupplyAreasCount,
			warnings,
		);

		return {
			result: {
				supplyAreas: filledSupplyAreas,
				badSupplyAreasCount,
			},
			dependencies: [this.folder + "/*"],
			warnings,
		};
	}
}

type SupplyAreaNoRegion = Omit<SupplyArea, keyof Region>;
async function loadSupplyArea(
	file: string,
	globalWarnings: WorldMapWarning[],
): Promise<SupplyAreaNoRegion[]> {
	const result: SupplyAreaNoRegion[] = [];
	try {
		const data = await readFileFromModOrHOI4AsJson<SupplyAreaFile>(
			file,
			supplyAreaFileSchema,
		);
		for (const supplyArea of data.supply_area) {
			const warnings: string[] = [];
			const id = supplyArea.id
				? supplyArea.id
				: (warnings.push(
						localize(
							"worldmap.warnings.supplyareanoid",
							'A supply area in "{0}" doesn\'t have id field.',
							file,
						),
					),
					-1);
			const name = supplyArea.name
				? supplyArea.name
				: (warnings.push(
						localize(
							"worldmap.warnings.supplyareanoname",
							"Supply area {0} doesn't have name field.",
							id,
						),
					),
					"");
			const value = supplyArea.value ?? 0;
			const states = supplyArea.states._values.map((v) => parseInt(v, 10));

			if (states.length === 0) {
				warnings.push(
					localize(
						"worldmap.warnings.supplyareanostates",
						'Supply area {0} in "{1}" doesn\'t have states.',
						id,
						file,
					),
				);
			}

			globalWarnings.push(
				...warnings.map<WorldMapWarning>((warning) => ({
					source: [{ type: "supplyarea", id }],
					relatedFiles: [file],
					text: warning,
				})),
			);

			result.push({
				id,
				name,
				states,
				value,
				file,
				token: supplyArea._token ?? null,
			});
		}
	} catch (e) {
		error(e);
	}

	return result;
}

function validateStatesInSupplyAreas(
	states: (State | undefined | null)[],
	supplyAreas: (SupplyArea | undefined | null)[],
	provinces: (Province | undefined | null)[],
	badSupplyAreasCount: number,
	warnings: WorldMapWarning[],
) {
	const stateToSupplyArea: Record<number, number> = {};

	for (let i = -badSupplyAreasCount; i < supplyAreas.length; i++) {
		const supplyArea = supplyAreas[i];
		if (!supplyArea) {
			continue;
		}

		const statesInSupplyArea = supplyArea.states
			.map((s) => {
				const state = states[s];
				if (stateToSupplyArea[s] !== undefined) {
					if (!state) {
						return undefined;
					}

					warnings.push({
						source: [
							...[
								supplyArea.id,
								stateToSupplyArea[s],
							].map<WorldMapWarningSource>((id) => ({
								type: "supplyarea",
								id,
							})),
							{ type: "state", id: s },
						],
						relatedFiles: [
							supplyArea.file,
							supplyAreas[stateToSupplyArea[s]]?.file ?? "",
							state.file,
						],
						text: localize(
							"worldmap.warnings.stateinmultiplesupplyareas",
							"State {0} exists in multiple supply areas: {1}, {2}.",
							s,
							stateToSupplyArea[s],
							supplyArea.id,
						),
					});
				} else {
					stateToSupplyArea[s] = supplyArea.id;
				}

				return state;
			})
			.filter((s): s is State => Boolean(s));

		const badStates = checkStatesContiguous(statesInSupplyArea, provinces);
		if (badStates) {
			warnings.push({
				source: [{ type: "supplyarea", id: i }],
				relatedFiles: [supplyArea.file],
				text: localize(
					"worldmap.warnings.statesnotcontiguous",
					"States in supply area {0} are not contiguous: {1}, {2}.",
					i,
					badStates[0],
					badStates[1],
				),
			});
		}
	}

	for (let i = 1; i < states.length; i++) {
		const state = states[i];
		if (!state) {
			continue;
		}
		if (!(i in stateToSupplyArea)) {
			warnings.push({
				source: [{ type: "state", id: i }],
				relatedFiles: [state.file],
				text: localize(
					"worldmap.warnings.statenosupplyarea",
					"State {0} is not in any supply area.",
					i,
				),
			});
		}
	}
}

type AreaState = Pick<State, "id" | "provinces">;
type AreaProvince = Pick<Province, "edges">;

// A candidate needs a passable edge into a reached state, not the other way around.
function incomingStates(states: AreaState[], provinces: (AreaProvince | undefined | null)[]) {
	const incoming: Record<number, AreaState[]> = {};
	for (const state of states) {
		for (const id of state.provinces) {
			for (const edge of provinces[id]?.edges ?? []) {
				if (edge.type === "impassable" || !provinces[edge.to]) {
					continue;
				}
				(incoming[edge.to] ??= []).push(state);
			}
		}
	}
	return incoming;
}

export function checkStatesContiguous(
	states: AreaState[],
	provinces: (AreaProvince | undefined | null)[],
): [number, number] | undefined {
	const first = states[0];
	if (!first || states.length === 1) {
		return undefined;
	}

	const incoming = incomingStates(states.slice(1), provinces);
	const reached: Record<number, boolean> = { [first.id]: true };
	const queue = [first];
	for (const current of queue) {
		for (const id of current.provinces) {
			for (const state of incoming[id] ?? []) {
				if (!reached[state.id]) {
					reached[state.id] = true;
					queue.push(state);
				}
			}
			delete incoming[id];
		}
	}

	const missing = states.find((state) => !reached[state.id]);
	return missing && [missing.id, parseInt(Object.keys(reached)[0] ?? "0", 10)];
}
