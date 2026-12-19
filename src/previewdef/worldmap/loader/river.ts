import { createTimeSlicer } from "../../../util/common";
import { readFileFromModOrHOI4 } from "../../../util/fileloader";
import type { LoaderSession } from "../../../util/loader/loader";
import { localize } from "../../../util/i18n";
import { BMP, parseBmp } from "../../../util/image/bmp/bmpparser";
import {
	ProgressReporter,
	River,
	RiverBmp,
	WorldMapWarning,
	Zone,
} from "../definitions";
import { FileLoader, LoadResultOD, addPointToZone, mapCheckpoint } from "./common";

export class RiverLoader extends FileLoader<RiverBmp> {
	protected async loadFromFile(session: LoaderSession): Promise<LoadResultOD<RiverBmp>> {
		const warnings: WorldMapWarning[] = [];
		return {
			result: await loadRivers(
				this.file,
				(e) => this.fireOnProgressEvent(e),
				warnings,
				mapCheckpoint(session),
			),
			warnings,
		};
	}

	public override toString() {
		return `[RiverLoader: ${this.file}]`;
	}
}

export async function loadRivers(
	file: string,
	progressReporter: ProgressReporter,
	warnings: WorldMapWarning[],
	checkpoint = createTimeSlicer(),
): Promise<RiverBmp> {
	await progressReporter(
		localize("worldmap.progress.loadingrivers", "Loading rivers..."),
	);

	const [riversImageBuffer] = await readFileFromModOrHOI4(file);
	const riversImage = parseBmp(
		riversImageBuffer.buffer as ArrayBuffer,
		riversImageBuffer.byteOffset,
	);
	const result: RiverBmp = {
		width: riversImage.width,
		height: riversImage.height,
		rivers: [],
	};

	if (riversImage.bitsPerPixel !== 8) {
		warnings.push({
			relatedFiles: [file],
			text: localize(
				"worldmap.warning.riverimagebpp",
				"The rivers image should be 8 bits per pixel, but it is {0}.",
				riversImage.bitsPerPixel,
			),
			source: [{ type: "river", name: "", index: -1 }],
		});

		return result;
	}

	result.rivers = await findRiverPointsList(riversImage, checkpoint);
	await validateRivers(file, result.rivers, warnings, checkpoint);

	return result;
}

export async function findRiverPointsList(riversImage: BMP, checkpoint = createTimeSlicer()): Promise<River[]> {
	// Flood-fill visitation must not overwrite the caller's pixel view or cached bytes.
	riversImage = { ...riversImage, data: new Uint8Array(riversImage.data) };

	const result: River[] = [];

	for (
		let y = riversImage.height - 1, sy = 0;
		y >= 0;
		y--, sy += riversImage.bytesPerRow
	) {
		await checkpoint();
		for (let x = 0, sx = sy; x < riversImage.width; x++, sx++) {
			const color = riversImage.data[sx] ?? 255;
			if (color > 11) {
				continue;
			}

			result.push(findRiverPoints(x, y, riversImage));
		}
	}

	return result;
}

function findRiverPoints(
	startX: number,
	startY: number,
	riversImage: BMP,
): River {
	const colors = new Map<number, number>();
	const ends: number[] = [];
	const boundingBox: Zone = { x: startX, y: startY, w: 1, h: 1 };
	const stack: { x: number; y: number }[] = [];
	stack.push({ x: startX, y: startY });
	let firstPoint = true;

	while (stack.length > 0) {
		const point = stack.pop()!;
		const { x, y } = point;
		const si = (riversImage.height - 1 - y) * riversImage.bytesPerRow + x;
		const di = y * riversImage.width + x;
		const color = riversImage.data[si] ?? 255;
		colors.set(di, color);
		riversImage.data[si] = 255;
		let adjecents = 0;
		if (x > 0 && (riversImage.data[si - 1] ?? 255) <= 11) {
			stack.push({ x: x - 1, y });
			adjecents++;
		}
		if (x < riversImage.width - 1 && (riversImage.data[si + 1] ?? 255) <= 11) {
			stack.push({ x: x + 1, y });
			adjecents++;
		}
		if (
			y > 0 &&
			(riversImage.data[si + riversImage.bytesPerRow] ?? 255) <= 11
		) {
			stack.push({ x, y: y - 1 });
			adjecents++;
		}
		if (
			y < riversImage.height - 1 &&
			(riversImage.data[si - riversImage.bytesPerRow] ?? 255) <= 11
		) {
			stack.push({ x, y: y + 1 });
			adjecents++;
		}
		if (adjecents === 0 || (adjecents === 1 && firstPoint)) {
			ends.push(di);
		}
		addPointToZone(boundingBox, point);
		firstPoint = false;
	}

	const convertedColors: Record<number, number> = {};
	for (const [di, value] of colors) {
		const x = di % riversImage.width;
		const y = Math.floor(di / riversImage.width);
		convertedColors[(y - boundingBox.y) * boundingBox.w + (x - boundingBox.x)] =
			value;
	}

	const convertedEnds: number[] = [];
	for (const end of ends) {
		const x = end % riversImage.width;
		const y = Math.floor(end / riversImage.width);
		convertedEnds.push(
			(y - boundingBox.y) * boundingBox.w + (x - boundingBox.x),
		);
	}

	return {
		colors: convertedColors,
		ends: convertedEnds,
		boundingBox,
	};
}

export async function validateRivers(
	file: string,
	rivers: River[],
	warnings: WorldMapWarning[],
	checkpoint = createTimeSlicer(),
): Promise<void> {
	for (let i = 0; i < rivers.length; i++) {
		await checkpoint();
		const river = rivers[i];
		if (river) {
			validateRiver(file, i, river, warnings);
		}
	}
}

function validateRiver(
	file: string,
	index: number,
	river: River,
	warning: WorldMapWarning[],
) {
	if (river.ends.length === 0) {
		warning.push({
			relatedFiles: [file],
			text: localize(
				"worldmap.warning.rivernoends",
				"River has no end points.",
			),
			source: [{ type: "river", name: riverToString(river), index: index }],
		});
	}

	const sources = river.ends.filter((end) => river.colors[end] === 0);
	if (sources.length === 0) {
		warning.push({
			relatedFiles: [file],
			text: localize(
				"worldmap.warning.rivernosource",
				"River has no source. Its end points are: {0}.",
				river.ends.map((e) => riverToString(river, e)).join(", "),
			),
			source: [
				{
					type: "river",
					name: riverToString(river, river.ends[0] ?? 0),
					index: index,
				},
			],
		});
	}

	if (sources.length > 1) {
		warning.push({
			relatedFiles: [file],
			text: localize(
				"worldmap.warning.rivermultiplesource",
				"River has multiple sources: {0}.",
				sources.map((s) => riverToString(river, s)).join(", "),
			),
			source: [
				{ type: "river", name: riverToString(river, sources[0]), index: index },
			],
		});
	}

	if (sources.length > 0) {
		const nonSourceEnds = river.ends.filter((end) => river.colors[end] !== 0);
		for (const end of nonSourceEnds) {
			validateJoiningRiver(file, index, river, end, warning);
		}
	}
}

function validateJoiningRiver(
	file: string,
	index: number,
	river: River,
	end: number,
	warning: WorldMapWarning[],
) {
	if (
		river.colors[end] === undefined ||
		river.colors[end] <= 2 ||
		river.colors[end] > 11
	) {
		return;
	}

	let current = end;
	const searched = new Set<number>();

	const candidates = [];
	while (true) {
		candidates.length = 0;
		if (current % river.boundingBox.w > 0) {
			candidates.push(current - 1);
		}
		if (current % river.boundingBox.w < river.boundingBox.w - 1) {
			candidates.push(current + 1);
		}
		if (current >= river.boundingBox.w) {
			candidates.push(current - river.boundingBox.w);
		}
		if (current < river.boundingBox.w * (river.boundingBox.h - 1)) {
			candidates.push(current + river.boundingBox.w);
		}

		searched.add(current);

		let next = -1;
		let adjecentToMark = false;
		for (const candidate of candidates) {
			if (searched.has(candidate)) {
				continue;
			}

			const candidateColor = river.colors[candidate];
			if (candidateColor === undefined) {
				continue;
			}

			if (candidateColor <= 2) {
				adjecentToMark = true;
				continue;
			}

			if (next === -1) {
				next = candidate;
			} else {
				warning.push({
					relatedFiles: [file],
					text: localize(
						"worldmap.warning.rivernoflowinorout",
						"River doesn't have flow-in or flow-out mark at {0}.",
						riverToString(river, current),
					),
					source: [
						{ type: "river", name: riverToString(river, end), index: index },
					],
				});
				return;
			}
		}

		if (next === -1) {
			if (!adjecentToMark) {
				warning.push({
					relatedFiles: [file],
					text: localize(
						"worldmap.warning.rivermayloop",
						"River may contain a loop at {0} ~ {1}.",
						riverToString(river, end),
						riverToString(river, current),
					),
					source: [
						{ type: "river", name: riverToString(river, end), index: index },
					],
				});
			}
			return;
		}

		current = next;
	}
}

function riverToString(river: River, point?: number) {
	if (point === undefined) {
		point = parseInt(Object.keys(river.colors)[0] ?? "0", 10);
	}

	const x = (point % river.boundingBox.w) + river.boundingBox.x;
	const y = Math.floor(point / river.boundingBox.w) + river.boundingBox.y;
	return `(${x}, ${y})`;
}
