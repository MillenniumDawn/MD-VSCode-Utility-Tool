import {
	Province,
	River,
	State,
	StrategicRegion,
	SupplyArea,
} from "./definitions";
import { FEWorldMap } from "./loader";
import { ViewPoint } from "./viewpoint";
import { TopBar, topBarHeight } from "./topbar";
import { feLocalize } from "../util/i18n";
import max from "lodash/max";
import { waterWarning } from "./colors";
import {
	isMouseHighlightVisible,
	isTooltipVisible,
	renderAllOffsets,
	RenderContext,
} from "./renderContext";
import { renderProvince } from "./provinceLayer";
import { getResourcesSize, renderResources } from "./stateLayer";

export interface OverlaySession {
	backCanvasContext: CanvasRenderingContext2D;
	viewPoint: ViewPoint;
	topBar: TopBar;
	worldMap: FEWorldMap;
	cursorX: number;
	cursorY: number;
	canvasWidth: number;
	canvasHeight: number;
}

export function renderSupplyRelated(
	renderContext: RenderContext,
	worldMap: FEWorldMap,
	context: CanvasRenderingContext2D,
	xOffset: number,
): void {
	const { renderedProvincesById, viewPoint } = renderContext;
	const visible = Object.values(renderedProvincesById);

	context.strokeStyle = "rgb(200, 0, 0)";
	worldMap.forEachRailwayTouching(visible, (railway) => {
		context.beginPath();
		context.lineWidth = Math.min(10, 2 * railway.level);
		let hasProvince = false;
		for (let i = 0; i < railway.provinces.length; i++) {
			const province = worldMap.getProvinceById(railway.provinces[i]);
			if (province) {
				if (!hasProvince) {
					context.moveTo(
						viewPoint.convertX(province.centerOfMass.x + xOffset),
						viewPoint.convertY(province.centerOfMass.y),
					);
				} else {
					context.lineTo(
						viewPoint.convertX(province.centerOfMass.x + xOffset),
						viewPoint.convertY(province.centerOfMass.y),
					);
				}
				hasProvince = true;
			} else {
				context.stroke();
				hasProvince = false;
			}
		}
		if (hasProvince) {
			context.stroke();
		}
	});

	context.fillStyle = "rgb(200, 0, 0)";
	const size = Math.min(30, viewPoint.scale * 10);
	for (const province of visible) {
		if (worldMap.getSupplyNodeByProvinceId(province.id) !== undefined) {
			const x = viewPoint.convertX(province.centerOfMass.x + xOffset);
			const y = viewPoint.convertY(province.centerOfMass.y);
			context.fillRect(x - size / 2, y - size / 2, size, size);
		}
	}
}

export function renderRivers(
	renderContext: RenderContext,
	worldMap: FEWorldMap,
	context: CanvasRenderingContext2D,
	xOffset: number,
): void {
	const { viewPoint, topBar } = renderContext;
	const showRiverWarning =
		topBar.colorSet$.value === "warnings" &&
		topBar.warningFilter.selectedValues$.value.includes("river");

	// Nearest-neighbour when magnifying keeps each river pixel a crisp square; smoothing when
	// shrinking blends thin rivers in rather than dropping pixels.
	const imageSmoothingEnabled = context.imageSmoothingEnabled;
	context.imageSmoothingEnabled = viewPoint.scale < 1;
	for (let i = 0; i < worldMap.rivers.length; i++) {
		const river = worldMap.rivers[i];
		if (
			river === undefined ||
			!viewPoint.bboxInView(river.boundingBox, xOffset)
		) {
			continue;
		}

		const image = getRiverImage(
			river,
			showRiverWarning && worldMap.hasRiverWarnings(i),
		);
		if (!image) {
			continue;
		}

		const { x, y, w, h } = river.boundingBox;
		context.drawImage(
			image,
			viewPoint.convertX(x + xOffset),
			viewPoint.convertY(y),
			w * viewPoint.scale,
			h * viewPoint.scale,
		);
	}
	context.imageSmoothingEnabled = imageSmoothingEnabled;
}

const riverColors = [
	0x00ff00, 0xff0000, 0xfffc00, 0x00e1ff, 0x00c8ff, 0x0096ff, 0x0064ff,
	0x0000ff, 0x0000ff, 0x0000c8, 0x000096, 0x000064,
];

const riverImages = new WeakMap<
	River,
	{ plain?: HTMLCanvasElement | null; warned?: HTMLCanvasElement | null }
>();

/**
 * The river's pixels as RGBA over its bounding box. `River.colors` is keyed by the bounding-box
 * row-major index, which is the pixel index of the image as it stands.
 */
export function riverPixels(river: River, warned: boolean): Uint8ClampedArray {
	const { w, h } = river.boundingBox;
	const pixels = new Uint8ClampedArray(w * h * 4);
	for (const key in river.colors) {
		const index = parseInt(key, 10);
		if (!(index >= 0 && index < w * h)) {
			continue;
		}
		const color = river.colors[key] ?? 0;
		const rgb =
			warned && color >= 3
				? waterWarning
				: (riverColors[color] ?? riverColors[0] ?? waterWarning);
		const offset = index * 4;
		pixels[offset] = (rgb >> 16) & 0xff;
		pixels[offset + 1] = (rgb >> 8) & 0xff;
		pixels[offset + 2] = rgb & 0xff;
		pixels[offset + 3] = 255;
	}
	return pixels;
}

function getRiverImage(
	river: River,
	warned: boolean,
): HTMLCanvasElement | null {
	let images = riverImages.get(river);
	if (!images) {
		images = {};
		riverImages.set(river, images);
	}
	const variant = warned ? "warned" : "plain";
	let image = images[variant];
	if (image === undefined) {
		image = createRiverImage(river, warned);
		images[variant] = image;
	}
	return image;
}

function createRiverImage(
	river: River,
	warned: boolean,
): HTMLCanvasElement | null {
	const { w, h } = river.boundingBox;
	if (w <= 0 || h <= 0) {
		return null;
	}
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const context = canvas.getContext("2d");
	if (!context) {
		return null;
	}
	const imageData = context.createImageData(w, h);
	imageData.data.set(riverPixels(river, warned));
	context.putImageData(imageData, 0, 0);
	return canvas;
}

export function renderHoverSelectionByViewMode(session: OverlaySession) {
	const { topBar, worldMap } = session;
	const viewMode = topBar.viewMode$.value;
	switch (viewMode) {
		case "province":
		case "warnings":
			renderProvinceHoverSelection(session, worldMap);
			break;
		case "state":
			renderStateHoverSelection(session, worldMap);
			break;
		case "strategicregion":
			renderStrategicRegionHoverSelection(session, worldMap);
			break;
		case "supplyarea":
			renderSupplyAreaHoverSelection(session, worldMap);
			break;
	}
}

export function renderLoadingText(
	backCanvasContext: CanvasRenderingContext2D,
	text: string,
) {
	backCanvasContext.font = "12px sans-serif";
	const mesurement = backCanvasContext.measureText(text);
	backCanvasContext.fillStyle = "black";
	backCanvasContext.fillRect(0, topBarHeight, 20 + mesurement.width, 32);
	backCanvasContext.fillStyle = "white";
	backCanvasContext.textAlign = "start";
	backCanvasContext.textBaseline = "top";
	backCanvasContext.fillText(text, 10, 10 + topBarHeight);
}

function renderHoverProvince(
	session: OverlaySession,
	province: Province,
	worldMap: FEWorldMap,
	renderAdjacent: boolean = true,
) {
	const { backCanvasContext, viewPoint } = session;
	backCanvasContext.fillStyle = "rgba(255, 255, 255, 0.7)";
	renderAllOffsets(viewPoint, province.boundingBox, worldMap.width, (xOffset) =>
		renderProvince(
			viewPoint,
			backCanvasContext,
			province,
			viewPoint.scale,
			xOffset,
		),
	);

	if (!renderAdjacent) {
		return;
	}

	for (const adjecent of province.edges) {
		const adjecentNumber = adjecent.to;
		if (adjecentNumber === -1 || adjecent.type === "impassable") {
			continue;
		}
		const adjecentProvince = worldMap.getProvinceById(adjecentNumber);
		if (adjecentProvince) {
			backCanvasContext.fillStyle = "rgba(255, 255, 255, 0.3)";
			renderAllOffsets(
				viewPoint,
				adjecentProvince.boundingBox,
				worldMap.width,
				(xOffset) =>
					renderProvince(
						viewPoint,
						backCanvasContext,
						adjecentProvince,
						viewPoint.scale,
						xOffset,
					),
			);
		}
	}
}

function renderSelectedProvince(
	session: OverlaySession,
	province: Province,
	worldMap: FEWorldMap,
) {
	session.backCanvasContext.fillStyle = "rgba(128, 255, 128, 0.7)";
	renderAllOffsets(
		session.viewPoint,
		province.boundingBox,
		worldMap.width,
		(xOffset) =>
			renderProvince(
				session.viewPoint,
				session.backCanvasContext,
				province,
				session.viewPoint.scale,
				xOffset,
			),
	);
}

function renderProvinceTooltip(
	session: OverlaySession,
	province: Province,
	worldMap: FEWorldMap,
) {
	const stateObject = worldMap.getStateByProvinceId(province.id);
	const strategicRegion = worldMap.getStrategicRegionByProvinceId(province.id);
	const supplyArea = stateObject
		? worldMap.getSupplyAreaByStateId(stateObject.id)
		: undefined;
	const railwayLevel = worldMap.getRailwayLevelByProvinceId(province.id);
	const supplyNode = worldMap.getSupplyNodeByProvinceId(province.id);
	const vp = stateObject?.victoryPoints[province.id];

	renderTooltip(
		session,
		`
${stateObject?.impassable ? "|r|" + feLocalize("worldmap.tooltip.impassable", "Impassable") : ""}
${feLocalize("worldmap.tooltip.province", "Province")}=${province.id}
${vp ? `${feLocalize("worldmap.tooltip.victorypoint", "Victory point")}=${vp}` : ""}
${
	stateObject
		? `
${feLocalize("worldmap.tooltip.state", "State")}=${stateObject.id}`
		: ""
}
${
	supplyArea
		? `
${feLocalize("worldmap.tooltip.supplyarea", "Supply area")}=${supplyArea.id}
`
		: ""
}
${
	railwayLevel
		? `
${feLocalize("worldmap.tooltip.railwaylevel", "Railway level")}=${railwayLevel}
`
		: ""
}
${
	supplyNode
		? `
${feLocalize("worldmap.tooltip.supplynode", "Supply node")}=true
`
		: ""
}
${
	strategicRegion
		? `
${feLocalize("worldmap.tooltip.strategicregion", "Strategic region")}=${strategicRegion.id}
`
		: ""
}
${
	stateObject
		? `
${feLocalize("worldmap.tooltip.owner", "Owner")}=${stateObject.owner}
${feLocalize("worldmap.tooltip.coreof", "Core of")}=${stateObject.cores.join(",")}
${feLocalize("worldmap.tooltip.manpower", "Manpower")}=${toCommaDivideNumber(stateObject.manpower)}`
		: ""
}
${
	supplyArea
		? `
${feLocalize("worldmap.tooltip.supplyvalue", "Supply value")}=${supplyArea.value}
`
		: ""
}
${feLocalize("worldmap.tooltip.type", "Type")}=${province.type}
${feLocalize("worldmap.tooltip.terrain", "Terrain")}=${province.terrain}
${
	strategicRegion && strategicRegion.navalTerrain
		? `
${feLocalize("worldmap.tooltip.navalterrain", "Naval terrain")}=${strategicRegion.navalTerrain}
`
		: ""
}
${feLocalize("worldmap.tooltip.coastal", "Coastal")}=${province.coastal}
${feLocalize("worldmap.tooltip.continent", "Continent")}=${province.continent !== 0 ? `${worldMap.continents[province.continent]}(${province.continent})` : "0"}
${feLocalize("worldmap.tooltip.adjacencies", "Adjacencies")}=${province.edges
			.filter((e) => e.type !== "impassable" && e.to !== -1)
			.map((e) => e.to)
			.join(",")}
${worldMap
	.getProvinceWarnings(province, stateObject, strategicRegion, supplyArea)
	.map((v) => "|r|" + v)
	.join("\n")}`,
	);
}

function renderProvinceHoverSelection(
	session: OverlaySession,
	worldMap: FEWorldMap,
) {
	let province = worldMap.getProvinceById(
		session.topBar.selectedProvinceId$.value,
	);
	if (province) {
		renderSelectedProvince(session, province, worldMap);
	}
	province = worldMap.getProvinceById(session.topBar.hoverProvinceId$.value);
	if (province) {
		if (
			session.topBar.selectedProvinceId$.value !== session.topBar.hoverProvinceId$.value &&
			isMouseHighlightVisible(session.topBar)
		) {
			renderHoverProvince(session, province, worldMap);
		}
		if (isTooltipVisible(session.topBar)) {
			renderProvinceTooltip(session, province, worldMap);
		}
	}
}

function renderStateHoverSelection(
	session: OverlaySession,
	worldMap: FEWorldMap,
) {
	const hover = worldMap.getStateById(session.topBar.hoverStateId$.value);
	renderHoverSelection(
		session,
		worldMap,
		hover,
		worldMap.getStateById(session.topBar.selectedStateId$.value),
	);
	hover &&
		isTooltipVisible(session.topBar) &&
		renderStateTooltip(session, hover, worldMap);
}

function renderStrategicRegionHoverSelection(
	session: OverlaySession,
	worldMap: FEWorldMap,
) {
	const hover = worldMap.getStrategicRegionById(
		session.topBar.hoverStrategicRegionId$.value,
	);
	renderHoverSelection(
		session,
		worldMap,
		hover,
		worldMap.getStrategicRegionById(
			session.topBar.selectedStrategicRegionId$.value,
		),
	);
	hover &&
		isTooltipVisible(session.topBar) &&
		renderStrategicRegionTooltip(session, hover, worldMap);
}

function renderSupplyAreaHoverSelection(
	session: OverlaySession,
	worldMap: FEWorldMap,
) {
	const hover = worldMap.getSupplyAreaById(
		session.topBar.hoverSupplyAreaId$.value,
	);

	renderHoverSelection(
		session,
		worldMap,
		worldMap.getSupplyAreaProvinces(session.topBar.hoverSupplyAreaId$.value),
		worldMap.getSupplyAreaProvinces(session.topBar.selectedSupplyAreaId$.value),
	);
	hover &&
		isTooltipVisible(session.topBar) &&
		renderSupplyAreaTooltip(session, hover, worldMap);
}

function renderHoverSelection(
	session: OverlaySession,
	worldMap: FEWorldMap,
	hover: { provinces: number[] } | undefined,
	selected: { provinces: number[] } | undefined,
) {
	if (selected) {
		for (const provinceId of selected.provinces) {
			const province = worldMap.getProvinceById(provinceId);
			if (province) {
				renderSelectedProvince(session, province, worldMap);
			}
		}
	}

	if (hover && isMouseHighlightVisible(session.topBar) && hover !== selected) {
		for (const provinceId of hover.provinces) {
			const province = worldMap.getProvinceById(provinceId);
			if (province) {
				renderHoverProvince(session, province, worldMap, false);
			}
		}
	}
}

function renderStateTooltip(
	session: OverlaySession,
	state: State,
	worldMap: FEWorldMap,
) {
	const supplyArea = worldMap.getSupplyAreaByStateId(state.id);
	renderTooltip(
		session,
		`
${state.impassable ? "|r|" + feLocalize("worldmap.tooltip.impassable", "Impassable") : ""}
${state.impassableIgnoredLinks.length > 0 ? feLocalize("worldmap.tooltip.impassableignoredlinks", "Impassable ignored links") + "=" + state.impassableIgnoredLinks.join(",") : ""}
${feLocalize("worldmap.tooltip.state", "State")}=${state.id}
${
	supplyArea
		? `
${feLocalize("worldmap.tooltip.supplyarea", "Supply area")}=${supplyArea.id}
`
		: ""
}
${feLocalize("worldmap.tooltip.owner", "Owner")}=${state.owner}
${feLocalize("worldmap.tooltip.coreof", "Core of")}=${state.cores.join(",")}
${feLocalize("worldmap.tooltip.manpower", "Manpower")}=${toCommaDivideNumber(state.manpower)}
${feLocalize("worldmap.tooltip.category", "Category")}=${state.category}
${
	supplyArea
		? `
${feLocalize("worldmap.tooltip.supplyvalue", "Supply value")}=${supplyArea.value}
`
		: ""
}
${feLocalize("worldmap.tooltip.provinces", "Provinces")}=${listIds(state.provinces)}
${worldMap
	.getStateWarnings(state, supplyArea)
	.map((v) => "|r|" + v)
	.join("\n")}`,
		(width, height) => {
			const { width: w, height: h } = getResourcesSize(state);
			return { width: Math.max(width, w), height: height + h };
		},
		(x, y) => {
			renderResources(session.backCanvasContext, state, x, y);
		},
	);
}

function renderStrategicRegionTooltip(
	session: OverlaySession,
	strategicRegion: StrategicRegion,
	worldMap: FEWorldMap,
) {
	renderTooltip(
		session,
		`
${feLocalize("worldmap.tooltip.strategicregion", "Strategic region")}=${strategicRegion.id}
${
	strategicRegion.navalTerrain
		? `
${feLocalize("worldmap.tooltip.navalterrain", "Naval terrain")}=${strategicRegion.navalTerrain}
`
		: ""
}
${feLocalize("worldmap.tooltip.provinces", "Provinces")}=${listIds(strategicRegion.provinces)}
${worldMap
	.getStrategicRegionWarnings(strategicRegion)
	.map((v) => "|r|" + v)
	.join("\n")}`,
	);
}

function renderSupplyAreaTooltip(
	session: OverlaySession,
	supplyArea: SupplyArea,
	worldMap: FEWorldMap,
) {
	renderTooltip(
		session,
		`
${feLocalize("worldmap.tooltip.supplyarea", "Supply area")}=${supplyArea.id}
${feLocalize("worldmap.tooltip.supplyvalue", "Supply value")}=${supplyArea.value}
${feLocalize("worldmap.tooltip.states", "States")}=${listIds(supplyArea.states)}
${worldMap
	.getSupplyAreaWarnings(supplyArea)
	.map((v) => "|r|" + v)
	.join("\n")}`,
	);
}

// A strategic region can have hundreds of provinces, more than fit on the map.
const maxListedIds = 50;

function listIds(ids: number[]): string {
	const rest = ids.length - maxListedIds;
	const listed = ids.slice(0, maxListedIds).join(",");
	return rest > 0 ? `${listed}\n${feLocalize("worldmap.tooltip.more", "and {0} more", rest)}` : listed;
}

// Splits a tooltip into rendered lines, carrying a |r| colour prefix onto every wrapped piece of
// the line that opened it.
function wrapTooltip(tooltip: string): string[] {
	const colorPrefix = /^\|r\|/;
	const regex = /(\n)|((?:\|r\|)?(?:.{40,59}[, ]|.{60}))/g;
	return tooltip
		.trim()
		.split(regex)
		.map((v, i, a) => {
			if (!v?.trim() || colorPrefix.test(v)) {
				return v;
			}
			for (let j = i - 1; j >= 0; j--) {
				const previous = a[j];
				if (!previous || previous === "\n") {
					return v;
				}
				const match = colorPrefix.exec(previous);
				if (match) {
					return match[0] + v;
				}
			}
			return v;
		})
		.filter((v): v is string => v !== undefined && v.trim() !== "");
}

// One entry is enough: the tooltip body only changes when the pointer moves onto something else,
// and the font is the same on every call, so a cached measurement stays valid.
let tooltipBodyLayout:
	| { body: string; lines: string[]; width: number }
	| undefined = undefined;

function layoutTooltipBody(
	context: CanvasRenderingContext2D,
	body: string,
): { body: string; lines: string[]; width: number } {
	if (tooltipBodyLayout?.body === body) {
		return tooltipBodyLayout;
	}

	const lines = wrapTooltip(body);
	tooltipBodyLayout = {
		body,
		lines,
		width: max(lines.map((t) => context.measureText(t).width)) ?? 0,
	};
	return tooltipBodyLayout;
}

function renderTooltip(
	session: OverlaySession,
	tooltip: string,
	sizeCallback?: (
		width: number,
		height: number,
	) => { width: number; height: number },
	renderCallback?: (x: number, y: number) => void,
) {
	const backCanvasContext = session.backCanvasContext;
	const cursorX = session.cursorX;
	const cursorY = session.cursorY;

	let mapX = session.viewPoint.convertBackX(cursorX);
	if (session.worldMap.width > 0 && mapX >= session.worldMap.width) {
		mapX -= session.worldMap.width;
	}
	const mapY = session.viewPoint.convertBackY(cursorY);

	const fontSize = 14;
	let toolTipOffsetX = 10;
	let toolTipOffsetY = 10;
	const marginX = 10;
	const marginY = 10;
	const linePadding = 3;

	backCanvasContext.font = `${fontSize}px sans-serif`;
	backCanvasContext.textAlign = "start";

	// Only the first two lines carry the cursor, so only they have to be laid out again on a
	// mousemove. The body -- the long part, and the part a big state or supply area makes longer
	// still -- is wrapped and measured once and reused until the hovered thing changes.
	const headerLines = wrapTooltip(
		`(${mapX}, ${mapY})\nX=${mapX}, Z=${session.worldMap.height - 1 - mapY}`,
	);
	const body = layoutTooltipBody(backCanvasContext, tooltip);
	const text = headerLines.concat(body.lines);

	let width = Math.max(
		body.width,
		max(headerLines.map((t) => backCanvasContext.measureText(t).width)) ?? 0,
	);
	let height = fontSize * text.length + linePadding * (text.length - 1);

	if (sizeCallback) {
		const result = sizeCallback(width, height);
		width = result.width;
		height = result.height;
	}

	// On the other side of the cursor where it would not fit, but never past the edge there: the box
	// starts with what the reader looks for.
	if (cursorX + toolTipOffsetX + width + 2 * marginX > session.canvasWidth) {
		toolTipOffsetX = Math.max(-10 - (width + 2 * marginX), -cursorX);
	}

	if (cursorY + toolTipOffsetY + height + 2 * marginY > session.canvasHeight) {
		toolTipOffsetY = Math.max(-10 - (height + 2 * marginY), topBarHeight - cursorY);
	}
	backCanvasContext.strokeStyle = "#7F7F7F";
	backCanvasContext.fillStyle = "white";
	backCanvasContext.textBaseline = "top";

	backCanvasContext.fillRect(
		cursorX + toolTipOffsetX,
		cursorY + toolTipOffsetY,
		width + 2 * marginX,
		height + 2 * marginY,
	);
	backCanvasContext.strokeRect(
		cursorX + toolTipOffsetX,
		cursorY + toolTipOffsetY,
		width + 2 * marginX,
		height + 2 * marginY,
	);

	text.forEach((t, i) => {
		backCanvasContext.fillStyle = "black";
		if (t.startsWith("|r|")) {
			backCanvasContext.fillStyle = "red";
			t = t.substring(3);
		}
		t = t.trim();
		backCanvasContext.fillText(
			t,
			cursorX + toolTipOffsetX + marginX,
			cursorY + toolTipOffsetY + marginY + i * (fontSize + linePadding),
		);
	});

	backCanvasContext.fillStyle = "black";
	if (renderCallback) {
		renderCallback(
			cursorX + toolTipOffsetX + marginX,
			cursorY +
				toolTipOffsetY +
				marginY +
				text.length * (fontSize + linePadding),
		);
	}
}

function toCommaDivideNumber(value: number): string {
	return value.toString(10).replace(/(?<!^)(\d{3})(?=(?:\d{3})*$)/g, ",$1");
}
