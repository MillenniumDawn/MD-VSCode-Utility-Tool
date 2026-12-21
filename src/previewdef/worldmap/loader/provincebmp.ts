import { createTimeSlicer, UserError } from "../../../util/common";
import type { LoaderSession } from "../../../util/loader/loader";
import { readFileFromModOrHOI4 } from "../../../util/fileloader";
import { localize } from "../../../util/i18n";
import { BMP, parseBmp } from "../../../util/image/bmp/bmpparser";
import {
	Point,
	ProgressReporter,
	ProvinceBmp,
	ProvinceEdgeGraph,
	ProvinceGraph,
	Region,
	WorldMapWarning,
} from "../definitions";
import { FileLoader, LoadResultOD, mapCheckpoint, mergeCoverZones } from "./common";

export class ProvinceBmpLoader extends FileLoader<ProvinceBmp> {
	protected async loadFromFile(session: LoaderSession): Promise<LoadResultOD<ProvinceBmp>> {
		const warnings: WorldMapWarning[] = [];
		return {
			result: await loadProvincesBmp(
				this.file,
				(e) => this.fireOnProgressEvent(e),
				warnings,
				mapCheckpoint(session),
			),
			warnings,
		};
	}

	public override toString() {
		return `[ProvinceBmpLoader: ${this.file}]`;
	}
}

async function loadProvincesBmp(
	provincesFile: string,
	progressReporter: ProgressReporter,
	warnings: WorldMapWarning[],
	checkpoint: () => Promise<void>,
): Promise<ProvinceBmp> {
	await progressReporter(
		localize("worldmap.progress.loadingprovincebmp", "Loading province bmp..."),
	);

	const [provinceMapImageBuffer] = await readFileFromModOrHOI4(provincesFile);
	const provinceMapImage = parseBmp(
		provinceMapImageBuffer.buffer as ArrayBuffer,
		provinceMapImageBuffer.byteOffset,
	);

	await progressReporter(
		localize(
			"worldmap.progress.calculatingregion",
			"Calculating province region...",
		),
	);

	const { colorByPosition, provinces: colorOnlyProvinces } =
		await getProvincesByPosition(provinceMapImage, checkpoint);

	const width = provinceMapImage.width;
	const height = provinceMapImage.height;
	const provincesWithZone = await fillProvinceZones(
		colorOnlyProvinces,
		colorByPosition,
		width,
		height,
		provincesFile,
		warnings,
		checkpoint,
	);

	await progressReporter(
		localize(
			"worldmap.progress.calculatingedge",
			"Calculating province edges...",
		),
	);

	// The annotation is the check that the two stages add up to a ProvinceGraph.
	const provinces: ProvinceGraph[] = await fillEdges(
		provincesWithZone,
		colorByPosition,
		width,
		height,
		checkpoint,
	);

	await validateProvince(colorByPosition, width, height, provincesFile, warnings, checkpoint);

	return {
		width,
		height,
		colorToProvince: byColor(provinces),
		provinces,
	};
}

type ColorContainer = { color: number };

// Bound per-color allocations for pathological province images.
const MAX_DISTINCT_PROVINCE_COLORS = 65_536;

function byColor<T extends ColorContainer>(provinces: T[]): Record<number, T> {
	const result: Record<number, T> = {};
	for (const province of provinces) {
		result[province.color] = province;
	}
	return result;
}

export async function getProvincesByPosition(
	provinceMapImage: BMP,
	checkpoint = createTimeSlicer(),
): Promise<{
	colorByPosition: Uint32Array;
	provinces: ColorContainer[];
}> {
	if (
		provinceMapImage.width % 256 !== 0 ||
		provinceMapImage.height % 256 !== 0
	) {
		throw new UserError(
			localize(
				"worldmap.error.multiply256",
				"Height and width of map image must be multiply of 256: {0}x{1}.",
				provinceMapImage.width,
				provinceMapImage.height,
			),
		);
	}

	// The loop below reads three bytes per pixel; any other depth would be read as colours
	// that no province has.
	if (provinceMapImage.bitsPerPixel !== 24) {
		throw new UserError(
			localize(
				"worldmap.error.provinceimagebpp",
				"The provinces image should be 24 bits per pixel, but it is {0}.",
				provinceMapImage.bitsPerPixel,
			),
		);
	}

	const colorByPosition = new Uint32Array(
		provinceMapImage.width * provinceMapImage.height,
	);
	const bitmapData = provinceMapImage.data;
	const provinces: ColorContainer[] = [];
	const seenColors = new Set<number>();
	// Most pixels repeat the one before them, so only a color change needs the set.
	let previousColor = -1;

	for (
		let y = provinceMapImage.height - 1,
			sy = 0,
			dy = (provinceMapImage.height - 1) * provinceMapImage.width;
		y >= 0;
		y--, sy += provinceMapImage.bytesPerRow, dy -= provinceMapImage.width
	) {
		for (
			let x = 0, sx = sy, dx = dy;
			x < provinceMapImage.width;
			x++, sx += 3, dx++
		) {
			const blue = bitmapData[sx + 2] ?? 0;
			const green = bitmapData[sx + 1] ?? 0;
			const red = bitmapData[sx] ?? 0;
			const color = (blue << 16) | (green << 8) | red;
			if (color !== previousColor && !seenColors.has(color)) {
				if (provinces.length >= MAX_DISTINCT_PROVINCE_COLORS) {
					throw new UserError(
						localize(
							"worldmap.error.toomanyprovinces",
							"The provinces image contains more than {0} distinct colors, exceeding the preview limit.",
							MAX_DISTINCT_PROVINCE_COLORS,
						),
					);
				}
				seenColors.add(color);
				provinces.push({ color });
			}
			previousColor = color;
			colorByPosition[dx] = color;
		}
		await checkpoint();
	}

	return {
		colorByPosition,
		provinces,
	};
}

type ProvinceWithZones = ColorContainer & Region & { coverZones: number[] };
async function fillProvinceZones(
	provincesWithoutCoverZones: ColorContainer[],
	colorByPosition: Uint32Array,
	width: number,
	height: number,
	file: string,
	warnings: WorldMapWarning[],
	checkpoint: () => Promise<void>,
): Promise<ProvinceWithZones[]> {
	const coverZonesByColor = new Map<number, number[]>();
	for (const province of provincesWithoutCoverZones) {
		coverZonesByColor.set(province.color, []);
	}

	// Visit bottom right first as the old stack did, allocating only the squares we keep.
	function cover(x: number, y: number, size: number): void {
		const color = colorByPosition[y * width + x] ?? 0;
		for (let row = y; row < y + size; row++) {
			const start = row * width + x;
			for (let i = start; i < start + size; i++) {
				if (colorByPosition[i] !== color) {
					const half = size >> 1;
					cover(x + half, y + half, half);
					cover(x, y + half, half);
					cover(x + half, y, half);
					cover(x, y, half);
					return;
				}
			}
		}
		coverZonesByColor.get(color)?.push(x, y, size, size);
	}

	const blockSize = 256;
	for (let x = width - blockSize; x >= 0; x -= blockSize) {
		for (let y = height - blockSize; y >= 0; y -= blockSize) {
			cover(x, y, blockSize);
			await checkpoint();
		}
	}

	const provinces: ProvinceWithZones[] = [];
	for (const { color } of provincesWithoutCoverZones) {
		// The copy drops the spare capacity push() left behind.
		const coverZones = coverZonesByColor.get(color)?.slice() ?? [];
		const province = { color, coverZones, ...mergeCoverZones(coverZones, width) };
		provinces.push(province);
		if (provinces.length % 128 === 0) {
			await checkpoint();
		}
		if (
			province.boundingBox.w > width / 2 ||
			province.boundingBox.h > height / 2
		) {
			warnings.push({
				source: [{ type: "province", color: province.color, id: -1 }],
				relatedFiles: [file],
				text: localize(
					"worldmap.warnings.provincetoolarge",
					"The province is too large: {0}x{1}.",
					province.boundingBox.w,
					province.boundingBox.h,
				),
			});
		}
	}

	return provinces;
}

type EdgeDef = { edges: ProvinceEdgeGraph[] };
export async function fillEdges<T extends ColorContainer>(
	provincesWithoutEdges: T[],
	colorByPosition: Uint32Array,
	width: number,
	height: number,
	checkpoint = createTimeSlicer(),
): Promise<(T & EdgeDef)[]> {
	const accessedPixels = new Uint8Array(colorByPosition.length);

	const provinces: (T & EdgeDef)[] = [];
	const colorToProvince = new Map<number, T & EdgeDef>();
	for (const source of provincesWithoutEdges) {
		const province: T & EdgeDef = { ...source, edges: [] };
		provinces.push(province);
		colorToProvince.set(source.color, province);
	}

	const pixelStack: number[] = [];
	for (let i = accessedPixels.indexOf(0); i !== -1; i = accessedPixels.indexOf(0, i + 1)) {
		const color = colorByPosition[i] ?? 0;
		const edges = new Map<number, number[]>();
		pixelStack.push(i);
		while (pixelStack.length > 0) {
			findEdgePixels(pixelStack, edges, accessedPixels, color, colorByPosition, width, height);
			await checkpoint();
		}
		fillEdgesOfProvince(colorToProvince.get(color), edges, height);
	}

	return provinces;
}

function fillEdgesOfProvince(
	province: EdgeDef | undefined,
	edgePixelsByAdjecentProvince: Map<number, number[]>,
	height: number,
): void {
	if (province === undefined) {
		return;
	}
	// Only disconnected pieces of an existing province need to merge paths.
	const existing = province.edges.length
		? new Map(province.edges.map((edge) => [edge.toColor, edge]))
		: undefined;
	// Preserve numeric object-key order, with the off-map color (-1) last.
	const sortedEdges = [...edgePixelsByAdjecentProvince].sort(
		([a], [b]) => (a >>> 0) - (b >>> 0),
	);
	for (const [toColor, value] of sortedEdges) {
		const edge = existing?.get(toColor);
		const path = concatFlatEdges(value, height + 1);
		if (edge) {
			edge.path.push(...path);
		} else {
			province.edges.push({ toColor, path });
		}
	}
}

// Flood-fills part of a province, grouping its boundary segments by the colour
// on their far side (-1 past the top or bottom of the map). Each segment is four numbers
// x0, y0, x1, y1 in its group's array rather than a pair of points: a world map has millions of
// them, and an object per endpoint was most of what a load left for the garbage collector.
function findEdgePixels(
	pixelStack: number[],
	edgesByAdjecentColor: Map<number, number[]>,
	accessedPixels: Uint8Array,
	color: number,
	colorByPosition: Uint32Array,
	width: number,
	height: number,
): void {
	const addEdge = (
		adjecentColor: number,
		x0: number,
		y0: number,
		x1: number,
		y1: number,
	): void => {
		let edges = edgesByAdjecentColor.get(adjecentColor);
		if (edges === undefined) {
			edges = [];
			edgesByAdjecentColor.set(adjecentColor, edges);
		}
		edges.push(x0, y0, x1, y1);
	};
	const visit = (
		adjecentIndex: number,
		x0: number,
		y0: number,
		x1: number,
		y1: number,
	): void => {
		if (adjecentIndex < 0) {
			addEdge(-1, x0, y0, x1, y1);
			return;
		}
		const adjecentColor = colorByPosition[adjecentIndex] ?? 0;
		if (color !== adjecentColor) {
			addEdge(adjecentColor, x0, y0, x1, y1);
		} else if (!accessedPixels[adjecentIndex]) {
			pixelStack.push(adjecentIndex);
		}
	};

	// Bound the work even when one sea covers most of the map.
	for (let steps = 0; steps < 16_384 && pixelStack.length > 0; steps++) {
		const pixelIndex = pixelStack.pop()!;
		if (accessedPixels[pixelIndex]) {
			continue;
		}

		const x = pixelIndex % width;
		const y = Math.floor(pixelIndex / width);

		// Left, up, right, down; the map wraps horizontally but not vertically. Each side is
		// traced in the same rotational direction, so a province's segments chain head to tail.
		visit(x === 0 ? pixelIndex + width - 1 : pixelIndex - 1, x, y + 1, x, y);
		visit(pixelIndex - width, x, y, x + 1, y);
		visit(
			x === width - 1 ? pixelIndex - width + 1 : pixelIndex + 1,
			x + 1,
			y,
			x + 1,
			y + 1,
		);
		visit(
			y === height - 1 ? -1 : pixelIndex + width,
			x + 1,
			y + 1,
			x,
			y + 1,
		);

		accessedPixels[pixelIndex] = 1;
	}
}

export function concatEdges(edges: [Point, Point][]): Point[][] {
	const flatEdges: number[] = [];
	let maxY = 0;
	for (const [head, tail] of edges) {
		flatEdges.push(head.x, head.y, tail.x, tail.y);
		maxY = Math.max(maxY, head.y, tail.y);
	}
	return concatFlatEdges(flatEdges, maxY + 1);
}

// Joins directed segments, four numbers x0, y0, x1, y1 each, into paths. A point is keyed as
// x * stride + y, so stride has to be larger than every y: the map height plus one.
function concatFlatEdges(edges: number[], stride: number): Point[][] {
	const result: Point[][] = [];
	const edgeCount = edges.length >> 2;
	const accessedEdges = new Uint8Array(edgeCount);

	// Index segments by endpoint so joining is O(1) amortized instead of a findIndex scan.
	// byTail keys a point to the lowest-index edge whose tail (x1, y1) is that point and
	// nextByTail chains it to the next one; byHead does the same for heads (x0, y0). Almost
	// every point has one edge, so the map holds an index, not a list. Chains are ascending,
	// and firstUnaccessed skips consumed edges to return the lowest-index unconsumed match.
	const byTail = new Map<number, number>();
	const byHead = new Map<number, number>();
	const nextByTail: number[] = [];
	const nextByHead: number[] = [];
	for (let i = edgeCount - 1, j = i * 4; i >= 0; i--, j -= 4) {
		const headKey = (edges[j] ?? 0) * stride + (edges[j + 1] ?? 0);
		const nextHead = byHead.get(headKey);
		if (nextHead !== undefined) {
			nextByHead[i] = nextHead;
		}
		byHead.set(headKey, i);
		const tailKey = (edges[j + 2] ?? 0) * stride + (edges[j + 3] ?? 0);
		const nextTail = byTail.get(tailKey);
		if (nextTail !== undefined) {
			nextByTail[i] = nextTail;
		}
		byTail.set(tailKey, i);
	}
	const firstUnaccessed = (
		map: Map<number, number>,
		next: number[],
		key: number,
	): number => {
		const first = map.get(key);
		if (first === undefined) {
			return -1;
		}
		let edgeIndex = first;
		while (edgeIndex !== -1 && accessedEdges[edgeIndex]) {
			edgeIndex = next[edgeIndex] ?? -1;
		}
		if (edgeIndex !== first) {
			map.set(key, edgeIndex);
		}
		return edgeIndex;
	};

	for (let i = 0; i < edgeCount; i++) {
		if (accessedEdges[i]) {
			continue;
		}
		accessedEdges[i] = 1;

		// A path grows at both ends. Collecting the head side in its own array and reading it
		// backwards keeps that linear: unshifting each new point into a single array moved every
		// point already found, so assembling one border of k segments cost k^2 element moves, and
		// a coastline or the ocean/land boundary runs to thousands of segments. headPoints holds
		// x, y pairs in the order they were found, which is the reverse of their order in the path.
		const j = i * 4;
		let headX = edges[j] ?? 0;
		let headY = edges[j + 1] ?? 0;
		let tailX = edges[j + 2] ?? 0;
		let tailY = edges[j + 3] ?? 0;
		const headPoints: number[] = [];
		const tailPoints: number[] = [headX, headY, tailX, tailY];

		let foundNew = true;
		while (foundNew) {
			foundNew = false;
			const headTail = firstUnaccessed(
				byTail,
				nextByTail,
				headX * stride + headY,
			);
			if (headTail !== -1) {
				accessedEdges[headTail] = 1;
				foundNew = true;
				headX = edges[headTail * 4] ?? 0;
				headY = edges[headTail * 4 + 1] ?? 0;
				headPoints.push(headX, headY);
			}

			const tailHead = firstUnaccessed(
				byHead,
				nextByHead,
				tailX * stride + tailY,
			);
			if (tailHead !== -1) {
				accessedEdges[tailHead] = 1;
				foundNew = true;
				tailX = edges[tailHead * 4 + 2] ?? 0;
				tailY = edges[tailHead * 4 + 3] ?? 0;
				tailPoints.push(tailX, tailY);
			}
		}

		// Extend the last segment in place through straight runs.
		const path: Point[] = [];
		const headLength = headPoints.length;
		const pathLength = headLength + tailPoints.length;
		for (let k = 0; k < pathLength; k += 2) {
			const x =
				(k < headLength
					? headPoints[headLength - 2 - k]
					: tailPoints[k - headLength]) ?? 0;
			const y =
				(k < headLength
					? headPoints[headLength - 1 - k]
					: tailPoints[k - headLength + 1]) ?? 0;
			const start = path.at(-2);
			const end = path.at(-1);
			if (start && end && (x === start.x || y === start.y)) {
				end.x = x;
				end.y = y;
			} else {
				path.push({ x, y });
			}
		}
		result.push(path);
	}

	return result;
}

export async function validateProvince(
	colorByPosition: Uint32Array,
	width: number,
	height: number,
	file: string,
	warnings: WorldMapWarning[],
	checkpoint = createTimeSlicer(),
): Promise<void> {
	for (let y = 1, index = width; y < height; y++) {
		await checkpoint();
		for (let x = 0; x < width; x++, index++) {
			const i1 = index + (x === width - 1 ? -width : 0) + 1;
			const c0 = colorByPosition[index] ?? 0;
			const c1 = colorByPosition[i1] ?? 0;
			if (c0 === c1) {
				continue;
			}
			const c2 = colorByPosition[index - width] ?? 0;
			const c3 = colorByPosition[i1 - width] ?? 0;
			if (
				c0 !== c2 &&
				c0 !== c3 &&
				c1 !== c2 &&
				c1 !== c3 &&
				c2 !== c3
			) {
				const colors = [c0, c1, c2, c3];
				warnings.push({
					source: colors.map((color) => ({ color, id: -1, type: "province" })),
					relatedFiles: [file],
					text: localize(
						"worldmap.warnings.xcrossing",
						"Map invalid X crossing at: ({0}, {1}).",
						x,
						y - 1,
					),
				});
			}
		}
	}
}
