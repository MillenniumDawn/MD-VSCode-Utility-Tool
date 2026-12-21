import {
	Zone,
	Point,
	Region,
	MapLoaderExtra,
	WorldMapWarning,
} from "../definitions";
import { DetailValue, Enum, HOIPartial, SchemaDef } from "../../../hoiformat/schema";
import { HoiSyntaxError } from "../../../hoiformat/hoiparser";
import { readFileFromModOrHOI4AsJson } from "../../../util/fileloader";
import { clipNumber, createTimeSlicer, hsvToRgb } from "../../../util/common";
import {
	Loader as CommonLoader,
	FileLoader as CommonFileLoader,
	FolderLoader as CommonFolderLoader,
	FolderFileFailure,
	LoaderSession,
	mergeInLoadResult as commonMergeInLoadResult,
	LoadResult as CommonLoadResult,
	LoadResultOD as CommonLoadResultOD,
} from "../../../util/loader/loader";
import { localize } from "../../../util/i18n";

export function mapCheckpoint(session: LoaderSession): () => Promise<void> {
	const slice = createTimeSlicer();
	return async () => {
		await slice();
		session.throwIfCancelled();
	};
}

export abstract class Loader<T> extends CommonLoader<T, MapLoaderExtra> {}
export abstract class FileLoader<T> extends CommonFileLoader<
	T,
	MapLoaderExtra
> {}
export abstract class FolderLoader<T, F> extends CommonFolderLoader<
	T,
	F,
	MapLoaderExtra,
	MapLoaderExtra
> {
	// A file the folder could not load is a warning on the map, not an error page: the merge runs
	// over the files that did load and the skipped ones are listed next to every other warning.
	protected async mergeFiles(
		fileResults: LoadResult<F>[],
		session: LoaderSession,
		failures: FolderFileFailure[],
	): Promise<LoadResult<T>> {
		const result = await this.mergeLoadedFiles(fileResults, session);
		for (const failure of failures) {
			result.warnings.push(
				fileLoadFailureWarning(failure.file, failure.error),
			);
		}
		return result;
	}

	protected abstract mergeLoadedFiles(
		fileResults: LoadResult<F>[],
		session: LoaderSession,
	): Promise<LoadResult<T>>;
}

export function fileLoadFailureWarning(
	file: string,
	error: unknown,
): WorldMapWarning {
	return {
		source: [],
		relatedFiles: [file],
		text: localize(
			"worldmap.warnings.fileloadfailed",
			'Failed to load "{0}": {1}',
			file,
			error instanceof Error ? error.message : String(error),
		),
	};
}

/** A syntax warning belongs to this revision of the file. I/O or dependency failures must retry. */
export async function loadMapDefinitions<T, R>(
	file: string,
	schema: SchemaDef<T>,
	definitions: (data: HOIPartial<T>) => R[] | Promise<R[]>,
): Promise<LoadResultOD<R[]>> {
	let data: HOIPartial<T>;
	try {
		data = await readFileFromModOrHOI4AsJson<T>(file, schema);
	} catch (err) {
		if (!(err instanceof HoiSyntaxError)) {
			throw err;
		}
		return { result: [], warnings: [fileLoadFailureWarning(file, err)] };
	}
	return { result: await definitions(data), warnings: [] };
}

export const mergeInLoadResult = commonMergeInLoadResult;

export function mergeByNameWithDuplicateWarning<T extends { name: string }>(
	files: LoadResult<T[]>[],
	keep: "first" | "last",
	warning: (item: T, existing: T) => WorldMapWarning,
): { result: Record<string, T>; warnings: WorldMapWarning[] } {
	const warnings = mergeInLoadResult(files, "warnings");
	const items = new Map<string, T>();
	for (const file of files) {
		for (const item of file.result) {
			const existing = items.get(item.name);
			if (existing) {
				warnings.push(warning(item, existing));
			}
			if (!existing || keep === "last") {
				items.set(item.name, item);
			}
		}
	}
	return { result: Object.fromEntries(items), warnings };
}

export async function shouldReloadDependencies<T>(
	session: T,
	loaders: { shouldReload(session: T): Promise<boolean> }[],
): Promise<boolean> {
	return (
		await Promise.all(loaders.map((loader) => loader.shouldReload(session)))
	).some(Boolean);
}

export type LoadResult<T> = CommonLoadResult<T, MapLoaderExtra>;
export type LoadResultOD<T> = CommonLoadResultOD<T, MapLoaderExtra>;

export function convertColor(color: DetailValue<Enum> | undefined): number {
	if (!color) {
		return 0;
	}

	const vec = color._value._values.map((e) => parseFloat(e));
	if (vec.length < 3) {
		return 0;
	}

	if (!color._attachment || color._attachment.toLowerCase() === "rgb") {
		let [r, g, b] = vec;
		r = clipNumber(r ?? 0, 0, 255);
		g = clipNumber(g ?? 0, 0, 255);
		b = clipNumber(b ?? 0, 0, 255);
		return (r << 16) | (g << 8) | b;
	}

	if (color._attachment.toLowerCase() === "hsv") {
		const { r, g, b } = hsvToRgb(vec[0] ?? 0, vec[1] ?? 0, vec[2] ?? 0);
		return (r << 16) | (g << 8) | b;
	}

	return 0;
}

function isPlaceableId(id: number, reassignMinusOneId: boolean, badId: number): boolean {
	return Number.isInteger(id) && (reassignMinusOneId ? id >= -1 : id > badId);
}

export function sortItems<T extends { id: number }>(
	items: T[],
	validMaxId: number,
	onMaxIdTooLarge: (maxId: number) => void,
	onConflict: (newItem: T, existingItem: T, badId: number) => void,
	onNotExist: (startId: number, endId: number) => void,
	reassignMinusOneId: boolean = true,
	badId: number = -1,
	onInvalidId?: (item: T, badId: number, invalidId: number) => void,
): { sorted: T[]; badId: number } {
	// Newly allocated slots must not widen the range of caller-issued negative IDs.
	const initialBadId = badId;
	const maxId = items.reduce(
		(max, p) =>
			isPlaceableId(p.id, reassignMinusOneId, initialBadId) ? Math.max(max, p.id) : max,
		0,
	);
	if (maxId > validMaxId) {
		onMaxIdTooLarge(maxId);
	}

	const result: T[] = new Array(maxId + 1);
	items.forEach((p) => {
		if (reassignMinusOneId && p.id === -1) {
			p.id = badId--;
		} else if (!isPlaceableId(p.id, reassignMinusOneId, initialBadId)) {
			onInvalidId?.(p, badId, p.id);
			p.id = badId--;
		}
		if (result[p.id]) {
			const conflictItem = result[p.id];
			if (conflictItem) {
				onConflict(p, conflictItem, badId);
				conflictItem.id = badId--;
				result[conflictItem.id] = conflictItem;
			}
		}
		result[p.id] = p;
	});

	let lastNotExistStateId: number | undefined = undefined;
	for (let i = 1; i <= maxId; i++) {
		if (result[i]) {
			if (lastNotExistStateId !== undefined) {
				onNotExist(lastNotExistStateId, i - 1);
				lastNotExistStateId = undefined;
			}
		} else {
			if (lastNotExistStateId === undefined) {
				lastNotExistStateId = i;
			}
		}
	}

	return {
		sorted: result,
		badId,
	};
}

function mergeRegion<K extends string, T extends { [k in K]: number[] }>(
	input: T,
	subRegionIdType: K,
	subRegions: (Region | undefined | null)[],
	width: number,
	onRegionNotExist: (regionId: number) => void,
	onNoRegion: () => void,
): T & Region {
	const regionsInInput = input[subRegionIdType]
		.map((r) => {
			const region = subRegions[r];
			if (!region) {
				onRegionNotExist(r);
			}
			return region;
		})
		.filter((r): r is Region => !!r);

	let result: T & Region;
	if (regionsInInput.length > 0) {
		result = { ...input, ...mergeRegions(regionsInInput, width) };
	} else {
		result = {
			...input,
			boundingBox: { x: 0, y: 0, w: 0, h: 0 },
			centerOfMass: { x: 0, y: 0 },
			mass: 0,
		};
		if (input[subRegionIdType].length > 0) {
			onNoRegion();
		}
	}

	return result;
}

export function mergeRegionWithWarnings<
	K extends string,
	T extends { id: number; file: string } & { [k in K]: number[] },
>(
	input: T,
	subRegionIdType: K,
	subRegions: (Region | undefined | null)[],
	width: number,
	sourceType: "state" | "strategicregion" | "supplyarea",
	warnings: WorldMapWarning[],
	regionNotExistText: (regionId: number) => string,
	noRegionText: () => string,
): T & Region {
	const pushWarning = (text: string) =>
		warnings.push({
			source: [{ type: sourceType, id: input.id }],
			relatedFiles: [input.file],
			text,
		});

	return mergeRegion(
		input,
		subRegionIdType,
		subRegions,
		width,
		(regionId) => pushWarning(regionNotExistText(regionId)),
		() => pushWarning(noRegionText()),
	);
}

export function mergeRegions(regions: Region[], width: number): Region {
	return mergeParts(regions.length, (i) => regions[i]!, width);
}

// mergeRegions for a province's packed x, y, w, h cover zones.
export function mergeCoverZones(zones: readonly number[], width: number): Region {
	// One part refilled per zone, so nothing is allocated per zone.
	const boundingBox: Zone = { x: 0, y: 0, w: 0, h: 0 };
	const centerOfMass: Point = { x: 0, y: 0 };
	const part: Region = { boundingBox, centerOfMass, mass: 0 };
	return mergeParts(
		zones.length / 4,
		(i) => {
			const x = zones[i * 4]!;
			const y = zones[i * 4 + 1]!;
			const w = zones[i * 4 + 2]!;
			const h = zones[i * 4 + 3]!;
			boundingBox.x = x;
			boundingBox.y = y;
			boundingBox.w = w;
			boundingBox.h = h;
			centerOfMass.x = x + w / 2;
			centerOfMass.y = y + h / 2;
			part.mass = h * w;
			return part;
		},
		width,
	);
}

// partAt may reuse one object, so no part is held across calls.
function mergeParts(
	count: number,
	partAt: (index: number) => Region,
	width: number,
): Region {
	const oneFourthWidth = 0.25 * width;
	const halfWidth = 0.5 * width;
	const threeFourthWidth = 0.75 * width;
	let nearBorder = true;
	for (let i = 0; i < count && nearBorder; i++) {
		const z = partAt(i).boundingBox;
		nearBorder = z.w + z.x < oneFourthWidth || z.x > threeFourthWidth;
	}

	let massX = 0;
	let massY = 0;
	let mass = 0;

	let minX = 1e10;
	let minY = 1e10;
	let maxX = -1e10;
	let maxY = -1e10;

	for (let i = 0; i < count; i++) {
		const region = partAt(i);
		massX +=
			(region.centerOfMass.x +
				(nearBorder && region.centerOfMass.x > halfWidth ? -width : 0)) *
			region.mass;
		massY += region.centerOfMass.y * region.mass;
		mass += region.mass;
		const regionBondingBox = region.boundingBox;

		minX = Math.min(
			minX,
			regionBondingBox.x +
				(nearBorder && regionBondingBox.x > halfWidth ? -width : 0),
		);
		minY = Math.min(minY, regionBondingBox.y);
		maxX = Math.max(
			maxX,
			regionBondingBox.x +
				regionBondingBox.w +
				(nearBorder && regionBondingBox.x > halfWidth ? -width : 0),
		);
		maxY = Math.max(maxY, regionBondingBox.y + regionBondingBox.h);
	}

	let x = massX / mass;
	if (x < 0) {
		x += width;
	}

	if (minX < 0) {
		minX += width;
		maxX += width;
	}

	return {
		boundingBox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
		centerOfMass: { x, y: massY / mass },
		mass,
	};
}

export function addPointToZone(zone: Zone, point: Point): void {
	if (point.x < zone.x) {
		zone.w += zone.x - point.x;
		zone.x = point.x;
	} else if (point.x >= zone.x + zone.w) {
		zone.w = point.x - zone.x + 1;
	}

	if (point.y < zone.y) {
		zone.h += zone.y - point.y;
		zone.y = point.y;
	} else if (point.y >= zone.y + zone.h) {
		zone.h = point.y - zone.y + 1;
	}
}
