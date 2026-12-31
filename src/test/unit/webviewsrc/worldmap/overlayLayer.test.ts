import * as assert from "assert";
import type { OverlaySession, renderHoverSelectionByViewMode } from "../../../../../webviewsrc/worldmap/overlayLayer";
import type { ViewMode } from "../../../../../webviewsrc/worldmap/topbar";

interface Box { left: number; top: number; right: number; bottom: number; lines: string[] }

const canvas = { width: 800, height: 600 };

describe("worldmap hover box", () => {
	let render: typeof renderHoverSelectionByViewMode;
	let barHeight: number;

	before(() => {
		(globalThis as any).window = { __i18ntable: {} };
		(globalThis as any).acquireVsCodeApi = () => ({ getState: () => ({}) });
		render = require("../../../../../webviewsrc/worldmap/overlayLayer").renderHoverSelectionByViewMode;
		barHeight = require("../../../../../webviewsrc/worldmap/topbar").topBarHeight;
	});

	after(() => {
		delete (globalThis as any).window;
		delete (globalThis as any).acquireVsCodeApi;
	});

	const ids = (count: number) => Array.from({ length: count }, (_, i) => 10001 + i);

	// The box for what the cursor is on, with letters that are 7 px wide.
	function hover(viewMode: ViewMode, item: object, x: number, y: number, size = canvas): Box {
		let box: Box | undefined;
		const lines: string[] = [];
		const context = {
			measureText: (text: string) => ({ width: text.length * 7 }),
			fillText: (text: string) => lines.push(text),
			strokeRect: (left: number, top: number, width: number, height: number) => {
				box = { left, top, right: left + width, bottom: top + height, lines };
			},
			fillRect: () => undefined,
		};
		const value = (current: unknown) => ({ value: current });
		const session = {
			backCanvasContext: context,
			viewPoint: { convertBackX: () => 1, convertBackY: () => 2 },
			topBar: {
				viewMode$: value(viewMode),
				display: { selectedValues$: value(["tooltip"]) },
				hoverStateId$: value(1), selectedStateId$: value(undefined),
				hoverStrategicRegionId$: value(1), selectedStrategicRegionId$: value(undefined),
				hoverSupplyAreaId$: value(1), selectedSupplyAreaId$: value(undefined),
			},
			worldMap: {
				width: 0, height: 100,
				getStateById: (id?: number) => id && item, getStateWarnings: () => [], getSupplyAreaByStateId: () => undefined,
				getStrategicRegionById: (id?: number) => id && item, getStrategicRegionWarnings: () => [],
				getSupplyAreaById: (id?: number) => id && item, getSupplyAreaWarnings: () => [], getSupplyAreaProvinces: () => undefined,
			},
			cursorX: x, cursorY: y, canvasWidth: size.width, canvasHeight: size.height,
		};
		render(session as unknown as OverlaySession);
		return box!;
	}

	// The box at every place of the cursor on the map, 20 px apart.
	function* everywhere(viewMode: ViewMode, item: object, size = canvas): Generator<Box> {
		for (let y = barHeight; y < size.height; y += 20) {
			for (let x = 0; x < size.width; x += 20) {
				yield hover(viewMode, item, x, y, size);
			}
		}
	}

	const state = (extra: object = {}) =>
		({ id: 7, name: "STATE_7", owner: "USA", cores: ["USA"], category: "city", manpower: 1, impassableIgnoredLinks: [], provinces: ids(3), resources: {}, ...extra });

	it("lists the first fifty provinces or states and counts the rest", () => {
		// The list, with the count on a line of its own.
		const listed = (viewMode: ViewMode, item: object) =>
			/(Provinces|States)=(.*)/s.exec(hover(viewMode, item, 0, 0).lines.join("\n").replaceAll(",\n", ","))![2];

		assert.strictEqual(listed("strategicregion", { id: 120, provinces: ids(520) }), `${ids(50).join(",")}\nand 470 more`);
		assert.strictEqual(listed("strategicregion", { id: 120, provinces: ids(50) }), ids(50).join(","));
		assert.strictEqual(listed("state", state({ provinces: ids(100) })), `${ids(50).join(",")}\nand 50 more`);
		assert.strictEqual(listed("supplyarea", { id: 1, value: 2, states: ids(51) }), `${ids(50).join(",")}\nand 1 more`);
	});

	it("is on the map as a whole, wherever the cursor is", () => {
		for (const box of [
			...everywhere("strategicregion", { id: 120, provinces: ids(520) }),
			...everywhere("state", state({ resources: { oil: 5, steel: 8 } })),
		]) {
			assert.ok(box.left >= 0 && box.right <= canvas.width && box.top >= barHeight && box.bottom <= canvas.height, JSON.stringify(box));
		}
	});

	it("shows its upper left part where the map is too small for it", () => {
		const region = { id: 120, provinces: ids(520) };

		for (const box of everywhere("strategicregion", region, { width: 300, height: 600 })) {
			assert.ok(box.left >= 0, JSON.stringify(box));
		}
		for (const box of everywhere("strategicregion", region, { width: 800, height: 150 })) {
			assert.ok(box.top >= barHeight, JSON.stringify(box));
		}
	});
});
