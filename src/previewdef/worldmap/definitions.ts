import { Token } from "../../hoiformat/hoiparser";
import { Warning } from "../../util/common";
import {
	isOptionalOffset,
	isOptionalBytes,
	isRecord,
} from "../../util/messageguards";

export interface WorldMapData {
	width: number;
	height: number;
	provinces: (Province | undefined | null)[]; // count of provinces
	states: (State | undefined | null)[];
	countries: Country[];
	strategicRegions: (StrategicRegion | undefined | null)[];
	supplyAreas: (SupplyArea | undefined | null)[];
	railways: (Railway | undefined | null)[];
	supplyNodes: (SupplyNode | undefined | null)[];
	provincesCount: number;
	statesCount: number;
	countriesCount: number;
	strategicRegionsCount: number;
	supplyAreasCount: number;
	railwaysCount: number;
	supplyNodesCount: number;
	badProvincesCount: number; // non-negative count of synthetic "bad" provinces (ids -1 .. -N), 0 when none
	badStatesCount: number; // non-negative count of synthetic "bad" states (ids -1 .. -N), 0 when none
	badStrategicRegionsCount: number; // non-negative count of synthetic "bad" strategic regions (ids -1 .. -N), 0 when none
	badSupplyAreasCount: number; // non-negative count of synthetic "bad" supply areas (ids -1 .. -N), 0 when none
	continents: string[];
	terrains: Terrain[];
	resources: Resource[];
	rivers: River[];
	warnings: WorldMapWarning[];
}

export interface ProvinceBmp {
	width: number;
	height: number;
	colorToProvince: Record<number, ProvinceGraph>;
	provinces: ProvinceGraph[];
}

export interface ProvinceMap {
	width: number;
	height: number;
	provinces: (Province | undefined | null)[]; // count of provinces
	badProvincesCount: number; // non-negative count of synthetic "bad" provinces (ids -1 .. -N), 0 when none
	continents: string[];
	terrains: Terrain[];
	rivers: River[];
}

export interface ProvinceGraph extends Region {
	color: number;
	// Flat x, y, w, h per zone: a world map has over a million, too many for an object each.
	coverZones: number[];
	edges: ProvinceEdgeGraph[];
}

export interface ProvinceDefinition {
	id: number;
	color: number;
	type: string;
	coastal: boolean;
	terrain: string;
	continent: number;
}

export type Province = Omit<ProvinceGraph & ProvinceDefinition, "edges"> & {
	edges: ProvinceEdge[];
};

export interface ProvinceEdgeGraph {
	toColor: number;
	path: Point[][];
}

export interface ProvinceEdgeAdjacency {
	from: number;
	to: number;
	through?: number;
	type: "impassable" | string;
	start?: Point;
	stop?: Point;
	rule?: string;
	row: string[];
}

export type ProvinceEdge = Omit<
	ProvinceEdgeGraph & ProvinceEdgeAdjacency,
	"from" | "row" | "toColor"
>;

export interface State extends Region, TokenInFile {
	id: number;
	name: string;
	manpower: number;
	category: string;
	owner: string | undefined;
	provinces: number[];
	cores: string[];
	impassable: boolean;
	impassableIgnoredLinks: number[];
	victoryPoints: Record<number, number | undefined>;
	resources: Record<string, number | undefined>;
}

export interface Railway {
	provinces: number[];
	level: number;
}

export interface SupplyNode {
	province: number;
	level: number;
}

export interface WorldMapWarning extends Warning<WorldMapWarningSource[]> {
	relatedFiles: string[];
}

export type WorldMapWarningSource =
	| WarningSourceProvince
	| WarningSourceIdOnly
	| WarningSourceName
	| WarningRiver;

interface WarningSourceBase {
	type: string;
}

interface WarningSourceProvince extends WarningSourceBase {
	type: "province";
	id: number | null;
	color: number;
}

interface WarningSourceIdOnly extends WarningSourceBase {
	type: "state" | "strategicregion" | "supplyarea" | "railway" | "supplynode";
	id: number;
}

interface WarningSourceName extends WarningSourceBase {
	type: "statecategory";
	name: string;
}

interface WarningRiver extends WarningSourceBase {
	type: "river";
	name: string;
	index: number;
}

export interface Country {
	tag: string;
	color: number;
}

export interface Terrain {
	name: string;
	color: number;
	isNaval: boolean;
	file: string;
}

export interface Resource {
	name: string;
	iconFrame: number;
	imageUri: string;
	file: string;
}

export interface StrategicRegion extends Region, TokenInFile {
	id: number;
	name: string;
	provinces: number[];
	navalTerrain: string | null;
}

export interface SupplyArea extends Region, TokenInFile {
	id: number;
	name: string;
	value: number;
	states: number[];
}

export interface StateCategory {
	name: string;
	color: number;
	file: string;
}

export interface RiverBmp {
	width: number;
	height: number;
	rivers: River[];
}

export interface River {
	colors: Record<number, number>;
	ends: number[];
	boundingBox: Zone;
}

export interface Point {
	x: number;
	y: number;
}

export interface Zone {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Region {
	boundingBox: Zone;
	centerOfMass: Point;
	mass: number;
}

interface TokenInFile {
	file: string;
	token: Token | null;
}

export type WorldMapMessage =
	| LoadedMessage
	| MapLoadedMessage
	| RequestMapItemMessage
	| MapItemMessage
	| ErrorMessage
	| ProgressMessage
	| ProvinceMapSummaryMessage
	| OpenFileMessage
	| ExportMapMessage
	| EnableSupplyAreaMessage;

interface LoadedMessage {
	command: "loaded";
	force: boolean;
}

interface MapLoadedMessage {
	command: "maploaded";
	transferId: number;
}

export interface RequestMapItemMessage {
	command:
		| "requestprovinces"
		| "requeststates"
		| "requestcountries"
		| "requeststrategicregions"
		| "requestsupplyareas"
		| "requestrailways"
		| "requestsupplynodes";
	start: number;
	end: number;
	transferId?: number;
}

export interface MapItemMessage {
	command:
		| "provinces"
		| "states"
		| "countries"
		| "warnings"
		| "continents"
		| "terrains"
		| "strategicregions"
		| "supplyareas"
		| "railways"
		| "supplynodes"
		| "resources";
	data: string;
	start: number;
	end: number;
	transferId?: number;
}

interface ErrorMessage {
	command: "error";
	data: string;
}

interface ProgressMessage {
	command: "progress";
	data: string;
}

interface ProvinceMapSummaryMessage {
	command: "provincemapsummary";
	data: WorldMapData;
	transferId?: number;
}

interface OpenFileMessage {
	command: "openfile";
	type: "state" | "strategicregion" | "supplyarea";
	file: string;
	start: number | undefined;
	end: number | undefined;
}

interface ExportMapMessage {
	command: "exportmap" | "requestexportmap";
	// The PNG itself, as bytes: a base64 data URI would hold three copies of a map that can run to
	// tens of megabytes.
	data?: Uint8Array | ArrayBuffer;
}

interface EnableSupplyAreaMessage {
	// Host to webview, so an open panel's supply-area controls follow the workspace setting.
	command: "enablesupplyarea";
	data: boolean;
}

const requestMapItemCommands: ReadonlySet<string> = new Set<
	RequestMapItemMessage["command"]
>([
	"requestprovinces",
	"requeststates",
	"requestcountries",
	"requeststrategicregions",
	"requestsupplyareas",
	"requestrailways",
	"requestsupplynodes",
]);

const syntheticMapItemCommands: ReadonlySet<string> = new Set([
	"requestprovinces",
	"requeststates",
	"requeststrategicregions",
	"requestsupplyareas",
]);

const openFileTypes: ReadonlySet<string> = new Set<OpenFileMessage["type"]>([
	"state",
	"strategicregion",
	"supplyarea",
]);

/**
 * Whether a message posted by the world map page is one the host handles, in the shape the
 * union above declares. The union is a type and says nothing at run time; this is the check
 * the handler runs before it reads a field.
 */
export function isWorldMapHostMessage(
	msg: unknown,
): msg is WorldMapMessage {
	if (!isRecord(msg) || typeof msg.command !== "string") {
		return false;
	}
	switch (msg.command) {
		case "loaded":
			return typeof msg.force === "boolean";
		case "maploaded":
			return isTransferId(msg.transferId);
		case "openfile":
			return (
				typeof msg.file === "string" &&
				typeof msg.type === "string" &&
				openFileTypes.has(msg.type) &&
				isOptionalOffset(msg.start) &&
				isOptionalOffset(msg.end)
			);
		case "exportmap":
		case "requestexportmap":
			return isOptionalBytes(msg.data);
		default:
			return (
				requestMapItemCommands.has(msg.command) &&
				typeof msg.start === "number" && Number.isSafeInteger(msg.start) &&
				typeof msg.end === "number" && Number.isSafeInteger(msg.end) &&
				msg.start < msg.end && msg.end - msg.start <= 5000 &&
				(msg.start >= 0 || syntheticMapItemCommands.has(msg.command)) &&
				(msg.transferId === undefined || isTransferId(msg.transferId))
			);
	}
}

function isTransferId(id: unknown): boolean {
	return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

export type ProgressReporter = (progress: string) => Promise<void>;

export type MapLoaderExtra = { warnings: WorldMapWarning[] };
