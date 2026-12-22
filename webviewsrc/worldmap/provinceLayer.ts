import { Point, Province, ProvinceEdge } from "./definitions";
import { bboxCenter, distanceHamming, distanceSqr } from "./graphutils";
import { FEWorldMap } from "./loader";
import { ViewPoint } from "./viewpoint";
import { getColorByColorSet, toColor } from "./colors";
import { isEdgeVisible, RenderContext } from "./renderContext";

export function renderMapBackground(
	worldMap: FEWorldMap,
	xOffset: number,
	renderContext: RenderContext,
) {
	const {
		mapCanvasContext: context,
		topBar,
		viewPoint,
		overwriteRenderPrecision,
	} = renderContext;
	const scale = viewPoint.scale;
	const renderedProvinces =
		renderContext.renderedProvincesByOffset[xOffset] ?? [];
	const { renderedProvincesById } = renderContext;
	renderContext.renderedProvincesByOffset[xOffset] = renderedProvinces;
	const edgeVisible = isEdgeVisible(topBar, viewPoint);

	worldMap.forEachProvince((province) => {
		if (renderContext.viewPoint.bboxInView(province.boundingBox, xOffset)) {
			const color = getColorByColorSet(
				topBar.colorSet$.value,
				province,
				worldMap,
				renderContext,
			);
			context.fillStyle = toColor(color);
			renderProvince(
				viewPoint,
				context,
				province,
				scale,
				xOffset,
				overwriteRenderPrecision,
			);
			renderedProvinces.push(province);
			renderedProvincesById[province.id] = province;
		}

		if (edgeVisible) {
			for (const edge of province.edges) {
				if (edge.path.length > 0) {
					continue;
				}

				const toProvince = worldMap.getProvinceById(edge.to);
				if (!toProvince) {
					continue;
				}

				const [startPoint, endPoint] = adjacencyPoints(
					edge,
					province,
					toProvince,
				);
				if (renderContext.viewPoint.lineInView(startPoint, endPoint, xOffset)) {
					if (!(province.id in renderedProvincesById)) {
						renderedProvinces.push(province);
						renderedProvincesById[province.id] = province;
					}
					if (!(edge.to in renderedProvincesById)) {
						renderedProvinces.push(toProvince);
						renderedProvincesById[edge.to] = toProvince;
					}
				}
			}
		}
	});
}

export function renderAllEdges(
	renderContext: RenderContext,
	worldMap: FEWorldMap,
	context: CanvasRenderingContext2D,
	xOffset: number,
) {
	const renderedProvinces =
		renderContext.renderedProvincesByOffset[xOffset] ?? [];
	const preciseEdge = renderContext.preciseEdge;
	const blackEdges: EdgeGeometryList = { provinces: [], edges: [] };
	const redEdges: EdgeGeometryList = { provinces: [], edges: [] };

	for (const province of renderedProvinces) {
		classifyEdges(renderContext, province, worldMap, blackEdges, redEdges);
	}

	context.strokeStyle = "black";
	context.beginPath();
	context.lineWidth = 2;
	for (let i = 0; i < blackEdges.edges.length; i++) {
		renderEdgeGeometry(
			renderContext,
			blackEdges.provinces[i]!,
			blackEdges.edges[i]!,
			context,
			xOffset,
			preciseEdge,
		);
	}
	context.stroke();

	context.strokeStyle = "red";
	context.beginPath();
	context.lineWidth = 2;
	for (let i = 0; i < redEdges.edges.length; i++) {
		renderEdgeGeometry(
			renderContext,
			redEdges.provinces[i]!,
			redEdges.edges[i]!,
			context,
			xOffset,
			preciseEdge,
		);
	}
	context.stroke();
}

export function renderProvince(
	viewPoint: ViewPoint,
	context: CanvasRenderingContext2D,
	province: Province,
	scale?: number,
	xOffset: number = 0,
	overwriteRenderPrecision?: number,
): void {
	scale = scale ?? viewPoint.scale;
	const renderPrecisionBase = 2;
	const renderPrecision =
		scale < 1
			? Math.pow(
					2,
					Math.floor(Math.log2(1 / scale)) +
						(overwriteRenderPrecision !== undefined ? 0 : renderPrecisionBase),
				)
			: (overwriteRenderPrecision ??
				(scale <= renderPrecisionBase
					? Math.pow(2, renderPrecisionBase + 1 - Math.round(scale))
					: 1));
	const renderPrecisionMask = renderPrecision - 1;
	const zones = province.coverZones;
	for (let i = 0; i < zones.length; i += 4) {
		const x = zones[i]!;
		const y = zones[i + 1]!;
		const w = zones[i + 2]!;
		if (w < renderPrecision) {
			// A grid-aligned small zone stands in for the whole block starting at its corner.
			if ((x & renderPrecisionMask) === 0 && (y & renderPrecisionMask) === 0) {
				fillMapRect(
					viewPoint,
					context,
					x + xOffset,
					y,
					renderPrecision,
					renderPrecision,
				);
			}
		} else {
			fillMapRect(viewPoint, context, x + xOffset, y, w, zones[i + 3]!);
		}
	}
}

// Both corners go through the view point so a fill edge rounds to the same
// canvas pixel as the border drawn along it.
function fillMapRect(
	viewPoint: ViewPoint,
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
): void {
	const left = viewPoint.convertX(x);
	const top = viewPoint.convertY(y);
	context.fillRect(
		left,
		top,
		viewPoint.convertX(x + w) - left,
		viewPoint.convertY(y + h) - top,
	);
}

interface EdgeGeometryList {
	provinces: Province[];
	edges: ProvinceEdge[];
}

function classifyEdges(
	renderContext: RenderContext,
	province: Province,
	worldMap: FEWorldMap,
	blackEdges: EdgeGeometryList,
	redEdges: EdgeGeometryList,
): void {
	const {
		provinceToState,
		provinceToStrategicRegion,
		stateToSupplyArea,
		topBar,
	} = renderContext;
	const viewMode = topBar.viewMode$.value;

	for (const edge of province.edges) {
		if (edge.to > province.id) {
			continue;
		}

		const stateFromId = provinceToState[province.id];
		const stateToId = provinceToState[edge.to];
		const stateFromImpassable =
			worldMap.getStateById(stateFromId)?.impassable ?? false;
		const stateToImpassable =
			worldMap.getStateById(stateToId)?.impassable ?? false;
		const impassable =
			edge.type === "impassable" ||
			stateFromImpassable !== stateToImpassable;
		const paths = edge.path;
		const isRed =
			impassable || (paths.length === 0 && edge.type !== "impassable");
		const strategicRegionFromId = provinceToStrategicRegion[province.id];
		const strategicRegionToId = provinceToStrategicRegion[edge.to];

		if (!impassable && paths.length > 0) {
			const sameStateBoundary =
				stateFromId === stateToId &&
				(stateFromId !== undefined ||
					strategicRegionFromId === strategicRegionToId);
			if (
				(viewMode === "state" && sameStateBoundary) ||
				(viewMode === "strategicregion" &&
					strategicRegionFromId === strategicRegionToId) ||
				(viewMode === "supplyarea" &&
					(sameStateBoundary ||
						(stateFromId !== undefined &&
							stateToId !== undefined &&
							stateToSupplyArea[stateFromId] ===
								stateToSupplyArea[stateToId])))
			) {
				continue;
			}
		}
		const geometry = isRed ? redEdges : blackEdges;
		geometry.provinces.push(province);
		geometry.edges.push(edge);
	}
}

function renderEdgeGeometry(
	renderContext: RenderContext,
	province: Province,
	edge: ProvinceEdge,
	context: CanvasRenderingContext2D,
	xOffset: number,
	preciseEdge?: boolean,
): void {
	const { renderedProvincesById, viewPoint } = renderContext;
	const scale = viewPoint.scale;
	const paths = edge.path;

	for (const path of paths) {
		if (path.length === 0) {
			continue;
		}
		const firstPoint = path[0];
		if (firstPoint === undefined) {
			continue;
		}
		context.moveTo(
			viewPoint.convertX(firstPoint.x + xOffset),
			viewPoint.convertY(firstPoint.y),
		);
		for (let j = 0; j < path.length; j++) {
			if (
				!preciseEdge &&
				scale <= 4 &&
				j % (scale < 1 ? Math.floor(10 / scale) : 6 - scale) !== 0 &&
				!isCriticalPoint(path, j)
			) {
				continue;
			}
			const pos = path[j];
			if (pos === undefined) {
				continue;
			}
			context.lineTo(
				viewPoint.convertX(pos.x + xOffset),
				viewPoint.convertY(pos.y),
			);
		}
	}

	if (paths.length === 0 && edge.type !== "impassable") {
		const toProvince = renderedProvincesById[edge.to];
		const [startPoint, endPoint] = adjacencyPoints(
			edge,
			province,
			toProvince,
		);
		context.moveTo(
			viewPoint.convertX(startPoint.x + xOffset),
			viewPoint.convertY(startPoint.y),
		);
		context.lineTo(
			viewPoint.convertX(endPoint.x + xOffset),
			viewPoint.convertY(endPoint.y),
		);
	}
}

const adjacencyEndpoints = new WeakMap<ProvinceEdge, {
	from: Province;
	to: Province;
	points: [Point, Point];
}>();

function adjacencyPoints(edge: ProvinceEdge, from: Province, to: Province | undefined): [Point, Point] {
	// With no target drawn there is no border scan to save, and caching it would replace the one
	// the background pass made.
	if (!to) {
		return findNearestPoints(edge.start, edge.stop, from, to);
	}
	const cached = adjacencyEndpoints.get(edge);
	if (cached && cached.from === from && cached.to === to) {
		return cached.points;
	}
	const points = findNearestPoints(edge.start, edge.stop, from, to);
	adjacencyEndpoints.set(edge, { from, to, points });
	return points;
}

function findNearestPoints(
	start: Point | undefined,
	end: Point | undefined,
	a: Province,
	b: Province | undefined,
): [Point, Point] {
	if (start && end) {
		return [start, end];
	}
	if (!b) {
		return [bboxCenter(a.boundingBox), bboxCenter(a.boundingBox)];
	}
	if (!start) {
		const t = start,
			u = a;
		start = end;
		a = b;
		end = t;
		b = u;
	}
	if (!start) {
		let nearestPair: [Point, Point] | undefined = undefined;
		let nearestPairDistance = 1e10;
		for (const ape of a.edges) {
			for (const ap of ape.path) {
				for (const app of ap) {
					for (const bpe of b.edges) {
						for (const bp of bpe.path) {
							for (const bpp of bp) {
								const disSqr = distanceSqr(app, bpp);
								if (disSqr < nearestPairDistance) {
									nearestPairDistance = disSqr;
									nearestPair = [app, bpp];
								}
							}
						}
					}
				}
			}
		}
		return (
			nearestPair ?? [bboxCenter(a.boundingBox), bboxCenter(a.boundingBox)]
		);
	} else {
		let nearestPair: [Point, Point] | undefined = undefined;
		let nearestPairDistance = 1e10;
		for (const bpe of b.edges) {
			for (const bp of bpe.path) {
				for (const bpp of bp) {
					const disSqr = distanceSqr(start, bpp);
					if (disSqr < nearestPairDistance) {
						nearestPairDistance = disSqr;
						nearestPair = [start, bpp];
					}
				}
			}
		}
		return (
			nearestPair ?? [bboxCenter(a.boundingBox), bboxCenter(a.boundingBox)]
		);
	}
}

function isCriticalPoint(path: Point[], index: number): boolean {
	const point = path[index];
	const previous = path[index - 1];
	const next = path[index + 1];
	return (
		index === 0 ||
		index === path.length - 1 ||
		(point !== undefined &&
			previous !== undefined &&
			next !== undefined &&
			distanceHamming(point, previous) > 2 &&
			distanceHamming(point, next) > 2)
	);
}
