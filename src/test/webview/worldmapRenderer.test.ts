import { canvasCalls, recordingCanvasContext, takeCanvasCalls } from "./setup";
import * as assert from "assert";
import { Province, State } from "../../previewdef/worldmap/definitions";
import { FEWorldMapClass } from "../../../webviewsrc/worldmap/loader";
import {
	getColorByColorSet,
	getHighConstrastColor,
	landNoWarning,
	landWarning,
	toColor,
	waterWarning,
} from "../../../webviewsrc/worldmap/colors";
import {
	isEdgeVisible,
	isLabelVisible,
	isRiverVisible,
	renderAllOffsets,
	RenderContext,
} from "../../../webviewsrc/worldmap/renderContext";
import {
	getResourcesSize,
	loadResourceImages,
	renderMapLabels,
	resourceImages,
} from "../../../webviewsrc/worldmap/stateLayer";
import { renderAllEdges, renderMapBackground, renderProvince } from "../../../webviewsrc/worldmap/provinceLayer";
import {
	renderHoverSelectionByViewMode,
	renderLoadingText,
	renderRivers,
	renderSupplyRelated,
	riverPixels,
} from "../../../webviewsrc/worldmap/overlayLayer";
import {
	mapRenderOptions,
	mapRenderState,
	Renderer,
	sameMapState,
} from "../../../webviewsrc/worldmap/renderer";
import { BehaviorSubject } from "rxjs";
import { TopBar, topBarHeight, warningsText } from "../../../webviewsrc/worldmap/topbar";
import { ViewPoint } from "../../../webviewsrc/worldmap/viewpoint";

function province(overrides: Partial<Province> = {}): Province {
	return {
		id: 1,
		color: 0xabcdef,
		type: "land",
		coastal: false,
		terrain: "plains",
		continent: 1,
		boundingBox: { x: 0, y: 0, w: 2, h: 2 },
		coverZones: [{ x: 0, y: 0, w: 2, h: 2 }],
		centerOfMass: { x: 1, y: 1 },
		edges: [],
		...overrides,
	} as Province;
}

function emptyMap(overrides: Record<string, unknown> = {}) {
	return new FEWorldMapClass({
		width: 8,
		height: 8,
		provinces: [],
		provincesCount: 0,
		states: [],
		statesCount: 0,
		countries: [],
		warnings: [],
		continents: [],
		terrains: [],
		strategicRegions: [],
		supplyAreas: [],
		railways: [],
		supplyNodes: [],
		resources: [],
		rivers: [],
		badProvincesCount: 0,
		badStatesCount: 0,
		badStrategicRegionsCount: 0,
		badSupplyAreasCount: 0,
		countriesCount: 0,
		railwaysCount: 0,
		supplyNodesCount: 0,
		...overrides,
	} as any);
}

function context(overrides: Partial<RenderContext> = {}): RenderContext {
	return {
		topBar: {
			viewMode$: { value: "province" },
			colorSet$: { value: "provinceid" },
			warningFilter: { selectedValues$: { value: ["province"] } },
			display: { selectedValues$: { value: [] } },
		} as unknown as TopBar,
		viewPoint: { scale: 1 } as ViewPoint,
		mapCanvasContext: {} as CanvasRenderingContext2D,
		provinceToState: {},
		provinceToStrategicRegion: {},
		stateToSupplyArea: {},
		renderedProvincesByOffset: {},
		renderedProvincesById: {},
		extraState: undefined,
		...overrides,
	};
}

function displayBar(selected: string[], viewMode = "province") {
	return {
		viewMode$: { value: viewMode },
		display: { selectedValues$: { value: selected } },
	} as unknown as TopBar;
}

function identityViewPoint(): ViewPoint {
	return {
		scale: 1,
		bboxInView: (_box: unknown, xOffset: number) => xOffset === 0,
		lineInView: () => false,
		convertX: (x: number) => x,
		convertY: (y: number) => y,
		convertBackX: (x: number) => x,
		convertBackY: (y: number) => y,
	} as unknown as ViewPoint;
}

function sharedEdge(
	type = "",
	path: { x: number; y: number }[][] = [
		[
			{ x: 2, y: 0 },
			{ x: 2, y: 2 },
		],
	],
) {
	const a = province({
		id: 1,
		edges: [{ to: 2, type, path: [] } as any],
	});
	const b = province({
		id: 2,
		boundingBox: { x: 2, y: 0, w: 2, h: 2 },
		coverZones: [{ x: 2, y: 0, w: 2, h: 2 }],
		centerOfMass: { x: 3, y: 1 },
		edges: [{ to: 1, type, path } as any],
	});
	return { a, b };
}

function drewStroke(
	calls: { method: string; strokeStyle: string; args: unknown[] }[],
	style: string,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
) {
	return (
		calls.some(
			(call) =>
				call.method === "moveTo" &&
				call.strokeStyle === style &&
				call.args[0] === x0 &&
				call.args[1] === y0,
		) &&
		calls.some(
			(call) =>
				call.method === "lineTo" &&
				call.strokeStyle === style &&
				call.args[0] === x1 &&
				call.args[1] === y1,
		)
	);
}

function paintEdges(
	viewMode: string,
	provinceToState: Record<number, number | undefined>,
	provinceToStrategicRegion: Record<number, number | undefined> = {},
	stateToSupplyArea: Record<number, number | undefined> = {},
	mapOverrides: Record<string, unknown> = {},
	edgeType = "",
	path?: { x: number; y: number }[][],
) {
	const { a, b } = sharedEdge(edgeType, path);
	const { canvasContext, calls } = recordingCanvasContext();
	const worldMap = emptyMap({
		provinces: [undefined, a, b],
		provincesCount: 3,
		...mapOverrides,
	});
	renderAllEdges(
		context({
			topBar: {
				viewMode$: { value: viewMode },
				display: { selectedValues$: { value: ["edge"] } },
			} as unknown as TopBar,
			viewPoint: identityViewPoint(),
			provinceToState,
			provinceToStrategicRegion,
			stateToSupplyArea,
			renderedProvincesByOffset: { 0: [a, b] },
			renderedProvincesById: { 1: a, 2: b },
			preciseEdge: true,
		}),
		worldMap,
		canvasContext,
		0,
	);
	return calls;
}

describe("webview/worldmap/colors", function () {
	it("pads a colour number to a six-digit CSS hex", function () {
		assert.strictEqual(toColor(0), "#000000");
		assert.strictEqual(toColor(0xff), "#0000ff");
		assert.strictEqual(toColor(0xabcdef), "#abcdef");
	});

	it("or's coastal onto the land, lake and sea type colours", function () {
		const map = emptyMap();
		const renderContext = context();
		assert.strictEqual(
			getColorByColorSet(
				"provincetype",
				province({ type: "land", coastal: false }),
				map,
				renderContext,
			),
			0x007f00,
		);
		assert.strictEqual(
			getColorByColorSet(
				"provincetype",
				province({ type: "land", coastal: true }),
				map,
				renderContext,
			),
			0x7f7f00,
		);
		assert.strictEqual(
			getColorByColorSet(
				"provincetype",
				province({ type: "sea", coastal: false }),
				map,
				renderContext,
			),
			0x00007f,
		);
		assert.strictEqual(
			getColorByColorSet(
				"provincetype",
				province({ type: "lake", coastal: true }),
				map,
				renderContext,
			),
			0x7fffff,
		);
	});

	it("keeps a sea province on the water default under manpower", function () {
		const color = getColorByColorSet(
			"manpower",
			province({ type: "sea" }),
			emptyMap(),
			context(),
		);
		assert.strictEqual(color, 0x1010b0);
	});

	it("paints a warned land province red and a clean one green", function () {
		const warned = province({ id: 1, color: 0x111111 });
		const map = emptyMap({
			provinces: [undefined, warned],
			provincesCount: 2,
			warnings: [
				{
					text: "bad",
					source: [{ type: "province", id: 1, color: 0x111111 }],
				},
			],
		});
		assert.strictEqual(
			getColorByColorSet("warnings", warned, map, context()),
			landWarning,
		);
		assert.strictEqual(
			getColorByColorSet(
				"warnings",
				province({ id: 2, type: "land" }),
				map,
				context(),
			),
			landNoWarning,
		);
	});

	it("drops province warnings when the warnings view filters them out", function () {
		const warned = province({ id: 1, color: 0x111111 });
		const map = emptyMap({
			provinces: [undefined, warned],
			provincesCount: 2,
			warnings: [
				{
					text: "bad",
					source: [{ type: "province", id: 1, color: 0x111111 }],
				},
			],
		});
		const color = getColorByColorSet(
			"warnings",
			warned,
			map,
			context({
				topBar: {
					viewMode$: { value: "warnings" },
					warningFilter: { selectedValues$: { value: [] } },
				} as unknown as TopBar,
			}),
		);
		assert.strictEqual(color, landNoWarning);
	});

	it("picks white text on a dark fill and black text on a light one", function () {
		assert.strictEqual(getHighConstrastColor(0), 0xffffff);
		assert.strictEqual(getHighConstrastColor(0xffffff), 0);
	});
});

describe("webview/worldmap/renderContext", function () {
	it("follows the display list when adapt-zooming is off", function () {
		assert.strictEqual(
			isEdgeVisible(displayBar(["edge"]), { scale: 0.1 } as ViewPoint),
			true,
		);
		assert.strictEqual(
			isEdgeVisible(displayBar([]), { scale: 8 } as ViewPoint),
			false,
		);
		assert.strictEqual(
			isRiverVisible(displayBar(["river"]), { scale: 0.1 } as ViewPoint),
			true,
		);
	});

	it("hides province edges until the zoom reaches the view-mode floor", function () {
		const topBar = displayBar(["edge", "adaptzooming"], "province");
		assert.strictEqual(
			isEdgeVisible(topBar, { scale: 1.99 } as ViewPoint),
			false,
		);
		assert.strictEqual(isEdgeVisible(topBar, { scale: 2 } as ViewPoint), true);
	});

	it("takes the floor from the current view mode", function () {
		const topBar = displayBar(["edge", "adaptzooming"], "strategicregion");
		assert.strictEqual(isEdgeVisible(topBar, { scale: 0.24 } as ViewPoint), false);
		assert.strictEqual(isEdgeVisible(topBar, { scale: 0.25 } as ViewPoint), true);
	});

	// The page drops the supply area option when the setting is off, and a stored view mode that
	// names it then reads back from the select as "".
	it("follows the display list with adapt-zooming off even for a view mode it has no floor for", function () {
		const topBar = displayBar(["edge", "label"], "");
		assert.strictEqual(isEdgeVisible(topBar, { scale: 1 } as ViewPoint), true);
		assert.strictEqual(isLabelVisible(topBar, { scale: 1 } as ViewPoint), true);
	});

	it("hides province labels until the zoom reaches the view-mode floor", function () {
		const topBar = displayBar(["label", "adaptzooming"], "province");
		assert.strictEqual(
			isLabelVisible(topBar, { scale: 2.99 } as ViewPoint),
			false,
		);
		assert.strictEqual(isLabelVisible(topBar, { scale: 3 } as ViewPoint), true);
	});

	it("hides rivers under adapt-zooming when the scale is below 1", function () {
		const topBar = displayBar(["river", "adaptzooming"]);
		assert.strictEqual(
			isRiverVisible(topBar, { scale: 0.5 } as ViewPoint),
			false,
		);
		assert.strictEqual(isRiverVisible(topBar, { scale: 1 } as ViewPoint), true);
	});

	it("paints every wrap that is still in view", function () {
		const offsets: number[] = [];
		const viewPoint = {
			bboxInView: (_box: unknown, xOffset: number) => xOffset < 20,
		} as ViewPoint;
		renderAllOffsets(viewPoint, { x: 0, y: 0, w: 10, h: 10 }, 10, (xOffset) =>
			offsets.push(xOffset),
		);
		assert.deepStrictEqual(offsets, [0, 10]);
	});

	it("returns after the first wrap when the step is 0", function () {
		const offsets: number[] = [];
		const viewPoint = {
			bboxInView: () => true,
		} as unknown as ViewPoint;
		renderAllOffsets(viewPoint, { x: 0, y: 0, w: 10, h: 10 }, 0, (xOffset) =>
			offsets.push(xOffset),
		);
		assert.deepStrictEqual(offsets, [0]);
	});

	it("does not paint a wrap that is out of view", function () {
		const offsets: number[] = [];
		const viewPoint = {
			bboxInView: () => false,
		} as unknown as ViewPoint;
		renderAllOffsets(viewPoint, { x: 0, y: 0, w: 10, h: 10 }, 10, (xOffset) =>
			offsets.push(xOffset),
		);
		assert.deepStrictEqual(offsets, []);
	});
});

describe("webview/worldmap/stateLayer", function () {
	it("sizes a missing resource icon as a 24-pixel square plus the label", function () {
		assert.deepStrictEqual(
			getResourcesSize({ resources: { steel: 5 } } as unknown as State, 1, 30),
			{ width: 54, height: 24 },
		);
	});

	it("skips a resource whose count is zero", function () {
		assert.deepStrictEqual(
			getResourcesSize(
				{ resources: { steel: 0, oil: 2 } } as unknown as State,
				1,
				10,
			),
			{ width: 34, height: 24 },
		);
	});

	it("writes each province id in province view", function () {
		const p = province({ id: 1, centerOfMass: { x: 1, y: 1 } });
		const { canvasContext, calls } = recordingCanvasContext();
		renderMapLabels(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesByOffset: { 0: [p] },
			}),
			emptyMap({ provinces: [undefined, p], provincesCount: 2 }),
			canvasContext,
			0,
		);
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillText" &&
					call.args[0] === "1" &&
					call.args[1] === 1 &&
					call.args[2] === 1,
			),
		);
	});

	it("writes a state id once for every province in that state", function () {
		const p1 = province({ id: 1 });
		const p2 = province({ id: 2 });
		const { canvasContext, calls } = recordingCanvasContext();
		renderMapLabels(
			context({
				viewPoint: identityViewPoint(),
				topBar: {
					viewMode$: { value: "state" },
					colorSet$: { value: "provinceid" },
					display: { selectedValues$: { value: [] } },
				} as unknown as TopBar,
				provinceToState: { 1: 1, 2: 1 },
				renderedProvincesByOffset: { 0: [p1, p2] },
			}),
			emptyMap({
				provinces: [undefined, p1, p2],
				provincesCount: 3,
				states: [
					undefined,
					{ id: 1, provinces: [1, 2], centerOfMass: { x: 5, y: 6 } },
				],
				statesCount: 2,
			}),
			canvasContext,
			0,
		);
		const labels = calls.filter(
			(call) => call.method === "fillText" && call.args[0] === "1",
		);
		assert.strictEqual(labels.length, 1);
		assert.deepStrictEqual(labels[0]?.args.slice(1), [5, 6]);
	});

	it("requests each resource icon once per URI, however often the map is re-emitted", function () {
		// The map is emitted on every progress step of a load; each emit used to start a fresh
		// download of every icon.
		const originalImage = (globalThis as any).Image;
		const created: { src: string; onload?: () => void }[] = [];
		(globalThis as any).Image = class {
			public onload?: () => void;
			private _src = "";
			get src() {
				return this._src;
			}
			set src(value: string) {
				this._src = value;
				created.push(this);
			}
		};
		try {
			const resources = [
				{ name: "steel", imageUri: "https://x/steel.png" },
				{ name: "oil", imageUri: "https://x/oil.png" },
			];
			loadResourceImages(resources);
			loadResourceImages(resources);
			loadResourceImages([...resources]);
			assert.deepStrictEqual(created.map((i) => i.src), ["https://x/steel.png", "https://x/oil.png"]);

			// A resource whose icon moved is fetched again, and the stale load does not win.
			const stale = created[0]!;
			loadResourceImages([{ name: "steel", imageUri: "https://x/steel2.png" }]);
			assert.strictEqual(created.length, 3);
			stale.onload?.();
			assert.strictEqual(resourceImages["steel"], undefined);
			created[2]!.onload?.();
			assert.strictEqual(resourceImages["steel"], created[2] as unknown as HTMLImageElement);
		} finally {
			(globalThis as any).Image = originalImage;
			delete resourceImages["steel"];
			delete resourceImages["oil"];
		}
	});
});

describe("webview/worldmap/topbar warningsText", function () {
	it("names each warning's sources before its text, one per line", function () {
		const text = warningsText([
			{ source: [{ type: "province", id: 12 }], text: "no owner", relatedFiles: [] },
			{ source: [{ type: "state", id: 3 }, { type: "river", name: "x" }], text: "bad river", relatedFiles: [] },
		] as any);
		assert.strictEqual(text, "World map warnings: \n\n[Province 12] no owner\n[State 3, River x] bad river");
	});

	it("includes the related paths in order even when no map item is named", function () {
		const text = warningsText([
			{ source: [{ type: "state", id: 3 }], text: "duplicate", relatedFiles: ["history/states/New State.txt", "history/states/Old State.txt"] },
			{ source: [], text: "bad map", relatedFiles: ["map/default.map"] },
			{ source: [], text: "gap", relatedFiles: [] },
		]);
		assert.strictEqual(text, "World map warnings: \n\n[State 3] duplicate (history/states/New State.txt, history/states/Old State.txt)\nbad map (map/default.map)\ngap");
	});

	it("says so when there are none", function () {
		assert.strictEqual(warningsText([]), "No warnings.");
	});
});

describe("webview/worldmap/ViewPoint", function () {
	it("culls adjacency lines in the shifted map copy", function () {
		const canvas = document.createElement("canvas");
		canvas.width = 100;
		canvas.height = 100;
		const view = new ViewPoint(canvas, { worldMap: undefined }, 0, { x: 100, y: 0, scale: 1 }, { interactive: false });
		const start = { x: 5, y: 20 };
		const end = { x: 15, y: 30 };
		assert.strictEqual(view.lineInView(start, end, 100), true);
		assert.strictEqual(view.lineInView(end, start, 100), true);
		assert.strictEqual(view.lineInView(start, end, 0), false);
		assert.strictEqual(view.lineInView(start, end, -100), false);
		view.x = -100;
		assert.strictEqual(view.lineInView(start, end, -100), true);
		view.x = 0;
		assert.strictEqual(view.lineInView(start, end, 0), true);
		assert.strictEqual(view.lineInView({ x: 5, y: 200 }, { x: 15, y: 210 }, 0), false);
		assert.strictEqual(view.lineInView({ x: 5, y: 20 }, { x: 5, y: 30 }, 0), true);
		assert.strictEqual(view.lineInView({ x: 5, y: 30 }, { x: 5, y: 20 }, 0), true);
		assert.strictEqual(view.lineInView({ x: 5, y: 200 }, { x: 5, y: 210 }, 0), false);
		view.x = 100;
		assert.strictEqual(view.lineInView({ x: 5, y: -10 }, { x: 5, y: 110 }, 100), true);
		assert.strictEqual(view.lineInView({ x: 5, y: 200 }, { x: 5, y: 210 }, 100), false);
	});
	function bodyListenerCounter() {
		const added: string[] = [];
		const removed: string[] = [];
		const originalAdd = document.body.addEventListener;
		const originalRemove = document.body.removeEventListener;
		document.body.addEventListener = function (this: unknown, type: string, ...rest: any[]) {
			added.push(type);
			return (originalAdd as any).call(this, type, ...rest);
		} as any;
		document.body.removeEventListener = function (this: unknown, type: string, ...rest: any[]) {
			removed.push(type);
			return (originalRemove as any).call(this, type, ...rest);
		} as any;
		return {
			added,
			removed,
			restore() {
				document.body.addEventListener = originalAdd;
				document.body.removeEventListener = originalRemove;
			},
		};
	}

	it("follows the mouse by default and lets go of the page on dispose", function () {
		const counter = bodyListenerCounter();
		try {
			const viewPoint = new ViewPoint(document.createElement("canvas"), { worldMap: undefined }, 0, { x: 0, y: 0, scale: 1 });
			assert.ok(counter.added.includes("mousemove"), counter.added.join(","));
			viewPoint.dispose();
			assert.deepStrictEqual([...counter.removed].sort(), [...counter.added].sort());
		} finally {
			counter.restore();
		}
	});

	it("touches no page listener when made for an offscreen canvas", function () {
		// The export builds one per click; before, each left its mouse handlers on the page.
		const counter = bodyListenerCounter();
		try {
			const viewPoint = new ViewPoint(document.createElement("canvas"), { worldMap: undefined }, 0, { x: 3, y: 4, scale: 2 }, { interactive: false });
			assert.deepStrictEqual(counter.added, []);
			assert.strictEqual(viewPoint.convertX(5), 4);
			viewPoint.dispose();
		} finally {
			counter.restore();
		}
	});
});

describe("webview/worldmap/Renderer.renderMapImpl", function () {
	it("fills each in-view province with its colour", function () {
		const canvas = document.createElement("canvas");
		canvas.width = 8;
		canvas.height = 8;

		const land = province({
			id: 1,
			color: 0xff0000,
			coverZones: [{ x: 1, y: 2, w: 3, h: 4 }],
			boundingBox: { x: 1, y: 2, w: 3, h: 4 },
			edges: [],
		});
		const worldMap = emptyMap({
			provinces: [undefined, land],
			provincesCount: 2,
		});
		const topBar = {
			viewMode$: { value: "province" },
			colorSet$: { value: "provinceid" },
			warningFilter: { selectedValues$: { value: [] } },
			display: { selectedValues$: { value: [] } },
		} as unknown as TopBar;

		Renderer.renderMapImpl(canvas, topBar, identityViewPoint(), worldMap, {
			preciseEdge: true,
			overwriteRenderPrecision: 1,
		});

		const calls = canvasCalls(canvas);
		assert.deepStrictEqual(
			{ method: calls[0]?.method, fillStyle: calls[0]?.fillStyle, args: calls[0]?.args },
			{ method: "fillRect", fillStyle: "black", args: [0, 0, 8, 8] },
		);
		const provinceFill = calls.find(
			(call) =>
				call.method === "fillRect" &&
				call.fillStyle === "#ff0000" &&
				call.args[0] === 1 &&
				call.args[1] === 2 &&
				call.args[2] === 3 &&
				call.args[3] === 4,
		);
		assert.ok(provinceFill);
	});

	it("strokes edges when the display list includes edge", function () {
		const { a, b } = sharedEdge();
		const canvas = document.createElement("canvas");
		canvas.width = 8;
		canvas.height = 8;
		Renderer.renderMapImpl(
			canvas,
			{
				viewMode$: { value: "province" },
				colorSet$: { value: "provinceid" },
				warningFilter: { selectedValues$: { value: [] } },
				display: { selectedValues$: { value: ["edge"] } },
			} as unknown as TopBar,
			identityViewPoint(),
			emptyMap({
				provinces: [undefined, a, b],
				provincesCount: 3,
			}),
			{ preciseEdge: true, overwriteRenderPrecision: 1 },
		);
		assert.ok(drewStroke(canvasCalls(canvas), "black", 2, 0, 2, 2));
	});
});

function subjectTopBar() {
	const subject = <T>(value: T) => new BehaviorSubject<T>(value);
	return {
		viewMode$: subject("province"),
		colorSet$: subject("provinceid"),
		hoverProvinceId$: subject<number | undefined>(undefined),
		selectedProvinceId$: subject<number | undefined>(undefined),
		hoverStateId$: subject<number | undefined>(undefined),
		selectedStateId$: subject<number | undefined>(undefined),
		hoverStrategicRegionId$: subject<number | undefined>(undefined),
		selectedStrategicRegionId$: subject<number | undefined>(undefined),
		hoverSupplyAreaId$: subject<number | undefined>(undefined),
		selectedSupplyAreaId$: subject<number | undefined>(undefined),
		warningFilter: { selectedValues$: subject<string[]>([]) },
		display: { selectedValues$: subject<string[]>([]) },
	};
}

function jsonViewPoint(json = { x: 0, y: 0, scale: 1 }): ViewPoint {
	return {
		...identityViewPoint(),
		...json,
		observable$: new BehaviorSubject(json),
		toJson: () => json,
	} as unknown as ViewPoint;
}

describe("webview/worldmap/renderer map state", function () {
	const base = () =>
		mapRenderState(
			emptyMap(),
			100,
			50,
			subjectTopBar() as unknown as TopBar,
			jsonViewPoint(),
		);

	it("reads the display list into one flag per layer", function () {
		const topBar = subjectTopBar();
		topBar.display.selectedValues$.next(["edge", "river", "fastrending"]);
		const state = mapRenderState(
			emptyMap(),
			100,
			50,
			topBar as unknown as TopBar,
			jsonViewPoint({ x: 3, y: 4, scale: 2 }),
		);
		assert.deepStrictEqual(
			{ ...state, worldMap: undefined, warningFilter: undefined },
			{
				worldMap: undefined,
				canvasWidth: 100,
				canvasHeight: 50,
				viewMode: "province",
				colorSet: "provinceid",
				warningFilter: undefined,
				edgeVisible: true,
				labelVisible: false,
				adaptZooming: false,
				fastRendering: true,
				supplyVisible: false,
				riverVisible: true,
				x: 3,
				y: 4,
				scale: 2,
			},
		);
	});

	it("always draws the first frame", function () {
		assert.strictEqual(sameMapState(undefined, base()), false);
	});

	it("skips a redraw when nothing the map depends on changed", function () {
		const state = base();
		assert.strictEqual(sameMapState(state, { ...state }), true);
	});

	const changes: [string, Record<string, unknown>][] = [
		["world map", { worldMap: emptyMap() }],
		["canvas width", { canvasWidth: 101 }],
		["canvas height", { canvasHeight: 51 }],
		["view mode", { viewMode: "state" }],
		["colour set", { colorSet: "terrain" }],
		["warning filter", { warningFilter: ["province"] }],
		["edge flag", { edgeVisible: true }],
		["label flag", { labelVisible: true }],
		["adapt-zooming flag", { adaptZooming: true }],
		["fast-rendering flag", { fastRendering: true }],
		["supply flag", { supplyVisible: true }],
		["river flag", { riverVisible: true }],
		["x", { x: 1 }],
		["y", { y: 1 }],
		["scale", { scale: 2 }],
	];
	for (const [name, change] of changes) {
		it(`redraws when the ${name} changes`, function () {
			const state = base();
			assert.strictEqual(sameMapState(state, { ...state, ...change }), false);
		});
	}

	it("draws edges precisely unless fast rendering is on", function () {
		assert.deepStrictEqual(mapRenderOptions(true), {});
		assert.deepStrictEqual(mapRenderOptions(false), {
			preciseEdge: true,
			overwriteRenderPrecision: 1,
		});
	});
});

describe("webview/worldmap/Renderer", function () {
	let frames: (() => void)[] = [];
	let originalRequestAnimationFrame: unknown;
	let renderer: Renderer | undefined;

	beforeEach(function () {
		frames = [];
		originalRequestAnimationFrame = (globalThis as any).requestAnimationFrame;
		(globalThis as any).requestAnimationFrame = (callback: () => void) => {
			frames.push(callback);
			return frames.length;
		};
	});

	afterEach(function () {
		renderer?.dispose();
		renderer = undefined;
		(globalThis as any).requestAnimationFrame = originalRequestAnimationFrame;
	});

	function flushFrames() {
		const pending = frames;
		frames = [];
		pending.forEach((callback) => callback());
	}

	function setup() {
		const worldMap = emptyMap();
		const loader = {
			worldMap,
			worldMap$: new BehaviorSubject(worldMap),
			progress$: new BehaviorSubject(0),
			loading$: new BehaviorSubject(false),
			progress: 0,
			progressText: "",
		};
		const topBar = subjectTopBar();
		const mainCanvas = document.createElement("canvas");
		renderer = new Renderer(
			mainCanvas,
			jsonViewPoint(),
			loader as any,
			topBar as any,
		);
		flushFrames();
		const backCanvas: HTMLCanvasElement = (renderer as any).backCanvas;
		const mapCanvas: HTMLCanvasElement = (renderer as any).mapCanvas;
		for (const canvas of [mainCanvas, backCanvas, mapCanvas]) {
			takeCanvasCalls(canvas);
		}
		return { renderer, loader, topBar, mainCanvas, backCanvas, mapCanvas };
	}

	it("clears the back buffer, lays the map on it, then copies it to the screen", function () {
		const { renderer, mainCanvas, backCanvas, mapCanvas } = setup();
		renderer.renderCanvas();

		const back = canvasCalls(backCanvas);
		assert.deepStrictEqual(
			{ method: back[0]?.method, fillStyle: back[0]?.fillStyle, args: back[0]?.args },
			{
				method: "fillRect",
				fillStyle: "black",
				args: [0, 0, window.innerWidth, window.innerHeight],
			},
		);
		assert.strictEqual(back[1]?.method, "drawImage");
		assert.strictEqual(back[1]?.args[0], mapCanvas);
		assert.deepStrictEqual(
			canvasCalls(mainCanvas).map((call) => [call.method, call.args[0]]),
			[["drawImage", backCanvas]],
		);
	});

	it("draws nothing while the window has no size", function () {
		const width = Object.getOwnPropertyDescriptor(window, "innerWidth");
		const height = Object.getOwnPropertyDescriptor(window, "innerHeight");
		Object.defineProperty(window, "innerWidth", { value: 0, configurable: true });
		Object.defineProperty(window, "innerHeight", { value: 0, configurable: true });
		try {
			const { mainCanvas, backCanvas } = setup();
			window.dispatchEvent(new Event("resize"));
			assert.deepStrictEqual(canvasCalls(backCanvas), []);
			assert.deepStrictEqual(canvasCalls(mainCanvas), []);
		} finally {
			for (const [name, descriptor] of [
				["innerWidth", width],
				["innerHeight", height],
			] as const) {
				if (descriptor) {
					Object.defineProperty(window, name, descriptor);
				} else {
					delete (window as any)[name];
				}
			}
		}
	});

	it("repaints the map only when something it depends on changed", function () {
		const { renderer, topBar, mainCanvas, mapCanvas } = setup();
		renderer.renderCanvas();
		assert.deepStrictEqual(canvasCalls(mapCanvas), []);
		assert.strictEqual(takeCanvasCalls(mainCanvas).length, 1);

		topBar.colorSet$.next("terrain");
		flushFrames();
		assert.ok(canvasCalls(mapCanvas).length > 0);
	});

	it("paints the loader's progress text over the map", function () {
		const { renderer, loader, backCanvas } = setup();
		loader.progressText = "Loading provinces";
		renderer.renderCanvas();
		assert.ok(
			canvasCalls(backCanvas).some(
				(call) => call.method === "fillText" && call.args[0] === "Loading provinces",
			),
		);
	});

	it("shows how far visualising has got while still loading", function () {
		const { renderer, loader, backCanvas } = setup();
		loader.loading$.next(true);
		loader.progress = 0.5;
		renderer.renderCanvas();
		assert.ok(
			canvasCalls(backCanvas).some(
				(call) =>
					call.method === "fillText" &&
					call.args[0] === "Visualizing map data: 50%",
			),
		);
	});

	it("paints no loading text once loading is done", function () {
		const { renderer, backCanvas } = setup();
		renderer.renderCanvas();
		assert.ok(!canvasCalls(backCanvas).some((call) => call.method === "fillText"));
	});

	it("folds several changes in one frame into one render", function () {
		const { topBar, mainCanvas } = setup();
		topBar.hoverProvinceId$.next(1);
		topBar.hoverProvinceId$.next(2);
		topBar.viewMode$.next("state");
		assert.strictEqual(frames.length, 1);
		assert.deepStrictEqual(canvasCalls(mainCanvas), []);
		flushFrames();
		assert.strictEqual(canvasCalls(mainCanvas).length, 1);
	});

	it("renders again when the mouse moves over the map", function () {
		const { mainCanvas } = setup();
		mainCanvas.dispatchEvent(new MouseEvent("mousemove"));
		assert.strictEqual(frames.length, 1);
		flushFrames();
		assert.strictEqual(canvasCalls(mainCanvas).length, 1);
	});

	it("stops repainting on resize once disposed", function () {
		const { renderer, mainCanvas } = setup();
		window.dispatchEvent(new Event("resize"));
		assert.strictEqual(takeCanvasCalls(mainCanvas).length, 1);
		renderer.dispose();
		window.dispatchEvent(new Event("resize"));
		assert.deepStrictEqual(canvasCalls(mainCanvas), []);
	});
});

describe("webview/worldmap/provinceLayer edges", function () {
	it("draws a passable shared edge only from the lower neighbour", function () {
		const calls = paintEdges("province", {});
		assert.ok(drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("hides an intra-state edge in state view", function () {
		const calls = paintEdges("state", { 1: 1, 2: 1 }, { 1: 1, 2: 1 });
		assert.ok(!drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("draws an inter-state edge in state view", function () {
		const calls = paintEdges(
			"state",
			{ 1: 1, 2: 2 },
			{ 1: 1, 2: 2 },
			{},
			{
				states: [
					undefined,
					{ id: 1, provinces: [1], impassable: false },
					{ id: 2, provinces: [2], impassable: false },
				],
				statesCount: 3,
			},
		);
		assert.ok(drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("hides an intra-region edge in strategicregion view", function () {
		const calls = paintEdges("strategicregion", {}, { 1: 7, 2: 7 });
		assert.ok(!drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("draws an inter-region edge in strategicregion view", function () {
		const calls = paintEdges("strategicregion", {}, { 1: 7, 2: 8 });
		assert.ok(drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("hides an inter-state edge that shares a supply area", function () {
		const calls = paintEdges(
			"supplyarea",
			{ 1: 1, 2: 2 },
			{ 1: 7, 2: 8 },
			{ 1: 3, 2: 3 },
		);
		assert.ok(!drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("draws an inter-state edge whose supply areas differ", function () {
		const calls = paintEdges(
			"supplyarea",
			{ 1: 1, 2: 2 },
			{ 1: 7, 2: 8 },
			{ 1: 3, 2: 4 },
		);
		assert.ok(drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("still draws an impassable intra-state edge in red", function () {
		const calls = paintEdges(
			"state",
			{ 1: 1, 2: 1 },
			{ 1: 1, 2: 1 },
			{},
			{},
			"impassable",
		);
		assert.ok(drewStroke(calls, "red", 2, 0, 2, 2));
		assert.ok(!drewStroke(calls, "black", 2, 0, 2, 2));
	});

	it("skips interior points on a dense edge when preciseEdge is off", function () {
		const points = [];
		for (let y = 0; y <= 10; y++) {
			points.push({ x: 2, y });
		}
		const { a, b } = sharedEdge("", [points]);
		const { canvasContext, calls } = recordingCanvasContext();
		renderAllEdges(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesByOffset: { 0: [a, b] },
				renderedProvincesById: { 1: a, 2: b },
				preciseEdge: false,
			}),
			emptyMap({ provinces: [undefined, a, b], provincesCount: 3 }),
			canvasContext,
			0,
		);
		assert.deepStrictEqual(
			calls
				.filter(
					(call) => call.method === "lineTo" && call.strokeStyle === "black",
				)
				.map((call) => call.args[1]),
			[0, 5, 10],
		);
	});

	it("keeps a sharp bend even when preciseEdge is off", function () {
		const { a, b } = sharedEdge("", [
			[
				{ x: 2, y: 0 },
				{ x: 2, y: 1 },
				{ x: 10, y: 5 },
				{ x: 2, y: 9 },
				{ x: 2, y: 10 },
			],
		]);
		const { canvasContext, calls } = recordingCanvasContext();
		renderAllEdges(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesByOffset: { 0: [a, b] },
				renderedProvincesById: { 1: a, 2: b },
				preciseEdge: false,
			}),
			emptyMap({ provinces: [undefined, a, b], provincesCount: 3 }),
			canvasContext,
			0,
		);
		assert.ok(drewStroke(calls, "black", 2, 0, 10, 5));
		assert.ok(
			calls.some(
				(call) =>
					call.method === "lineTo" &&
					call.strokeStyle === "black" &&
					call.args[0] === 2 &&
					call.args[1] === 10,
			),
		);
	});

	it("paints an empty-path adjacency in red between start and stop", function () {
		const a = province({ id: 1, edges: [] });
		const b = province({
			id: 2,
			edges: [
				{
					to: 1,
					type: "",
					path: [],
					start: { x: 0, y: 1 },
					stop: { x: 4, y: 1 },
				} as any,
			],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderAllEdges(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesByOffset: { 0: [a, b] },
				renderedProvincesById: { 1: a, 2: b },
				preciseEdge: true,
			}),
			emptyMap({ provinces: [undefined, a, b], provincesCount: 3 }),
			canvasContext,
			0,
		);
		assert.ok(drewStroke(calls, "red", 0, 1, 4, 1));
	});

	it("aims an adjacency with no stop at the nearest border of its target province", function () {
		const a = province({
			id: 1,
			edges: [{ to: 3, type: "", path: [[{ x: 6, y: 1 }]] } as any],
		});
		const b = province({
			id: 2,
			edges: [
				{ to: 1, type: "", path: [], start: { x: 0, y: 1 } } as any,
			],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderAllEdges(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesByOffset: { 0: [b] },
				renderedProvincesById: { 1: a, 2: b },
				preciseEdge: true,
			}),
			emptyMap({ provinces: [undefined, a, b], provincesCount: 3 }),
			canvasContext,
			0,
		);
		assert.ok(drewStroke(calls, "red", 0, 1, 6, 1));
	});
});

describe("webview/worldmap/adjacency endpoint caching", function () {
	function draw(a: Province | undefined, b: Province, offset = 0, scale = 1, targetDrawn = true) {
		const { canvasContext, calls } = recordingCanvasContext();
		const map = emptyMap({ provinces: [undefined, a, b], provincesCount: 3 });
		const renderContext = context({
			topBar: { ...displayBar(["edge"]), colorSet$: { value: "provinceid" } } as unknown as TopBar,
			viewPoint: Object.assign(identityViewPoint(), {
				scale,
				bboxInView: (box: Province["boundingBox"]) => box === b.boundingBox,
				convertX: (x: number) => x * scale,
				convertY: (y: number) => y * scale,
			}),
			mapCanvasContext: canvasContext,
			renderedProvincesById: a && targetDrawn ? { [a.id]: a } : {},
		});
		renderMapBackground(map, offset, renderContext);
		renderAllEdges(renderContext, map, canvasContext, offset);
		return calls;
	}

	it("shares the border scan between culling, drawing, panning and zooming", function () {
		let reads = 0;
		const nearest = { get x() { reads++; return 6; }, y: 1 };
		const a = province({ id: 1, edges: [{ to: 0, type: "", path: [[nearest, { x: 9, y: 1 }]] }] });
		const b = province({ id: 2, edges: [{ to: 1, type: "", path: [], start: { x: 0, y: 1 } }] });
		assert.ok(drewStroke(draw(a, b), "red", 0, 1, 6, 1));
		const firstReads = reads;
		assert.ok(firstReads > 1, "the first render must inspect the border");

		assert.ok(drewStroke(draw(a, b, 10, 2), "red", 20, 2, 32, 2));
		assert.strictEqual(reads, firstReads + 1, "only drawing the cached endpoint should read its x again");
	});

	it("keeps the border scan when the source is in view and the crossing and target are not", function () {
		let reads = 0;
		const nearest = { get x() { reads++; return 6; }, y: 1 };
		const a = province({ id: 1, edges: [{ to: 0, type: "", path: [[nearest, { x: 9, y: 1 }]] }] });
		const b = province({ id: 2, edges: [{ to: 1, type: "", path: [], start: { x: 0, y: 1 } }] });
		draw(a, b, 0, 1, false);
		const firstReads = reads;
		assert.ok(firstReads > 0, "the first render must inspect the border");

		draw(a, b, 0, 1, false);
		assert.strictEqual(reads, firstReads, "a redraw must not scan the border again");
	});

	it("recomputes when a target arrives or is replaced during loading", function () {
		const b = province({ id: 2, edges: [{ to: 1, type: "", path: [], start: { x: 0, y: 1 } }] });
		draw(undefined, b);
		const a = province({ id: 1, edges: [{ to: 0, type: "", path: [[{ x: 6, y: 1 }]] }] });
		assert.ok(drewStroke(draw(a, b), "red", 0, 1, 6, 1));
		const replacement = province({ id: 1, edges: [{ to: 0, type: "", path: [[{ x: 9, y: 1 }]] }] });
		assert.ok(drewStroke(draw(replacement, b), "red", 0, 1, 9, 1));
	});
});

describe("webview/worldmap/provinceLayer fills", function () {
	function fills(viewPoint: ViewPoint, coverZones: Province["coverZones"], overwriteRenderPrecision?: number) {
		const { canvasContext, calls } = recordingCanvasContext();
		renderProvince(viewPoint, canvasContext, province({ coverZones }), viewPoint.scale, 0, overwriteRenderPrecision);
		return calls.filter((call) => call.method === "fillRect").map((call) => call.args);
	}

	function viewPointAt(x: number, y: number, scale: number) {
		return new ViewPoint(document.createElement("canvas"), { worldMap: undefined }, 0, { x, y, scale }, { interactive: false });
	}

	it("fills a zone from its own corner, not shifted towards the top left", function () {
		// Unset precision is what the hover and selection overlays use: 4 at scale 1.
		assert.deepStrictEqual(fills(viewPointAt(0, 0, 1), [{ x: 4, y: 4, w: 4, h: 4 }]), [[4, 4, 4, 4]]);
	});

	it("fills a grid-aligned small zone's block from that zone's corner", function () {
		assert.deepStrictEqual(
			fills(viewPointAt(0, 0, 1), [
				{ x: 8, y: 0, w: 1, h: 1 },
				{ x: 9, y: 0, w: 1, h: 1 },
			]),
			[[8, 0, 4, 4]],
		);
	});

	it("ends a fill on the canvas pixel its border is drawn on", function () {
		const viewPoint = viewPointAt(0.3, 0.3, 1.5);
		const [[left, top, width, height]] = fills(viewPoint, [{ x: 2, y: 2, w: 3, h: 3 }], 1) as number[][];
		assert.strictEqual(left, viewPoint.convertX(2));
		assert.strictEqual(top, viewPoint.convertY(2));
		assert.strictEqual(left + width, viewPoint.convertX(5));
		assert.strictEqual(top + height, viewPoint.convertY(5));
	});
});

describe("webview/worldmap/overlayLayer", function () {
	it("draws a railway through rendered provinces at twice the level, capped at 10", function () {
		const a = province({ id: 1, centerOfMass: { x: 1, y: 1 } });
		const b = province({ id: 2, centerOfMass: { x: 5, y: 1 } });
		const { canvasContext, calls } = recordingCanvasContext();
		renderSupplyRelated(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesById: { 1: a, 2: b },
			}),
			emptyMap({
				provinces: [undefined, a, b],
				provincesCount: 3,
				railways: [{ provinces: [1, 2], level: 8 }],
				railwaysCount: 1,
			}),
			canvasContext,
			0,
		);
		assert.ok(
			calls.some((call) => call.method === "stroke" && call.lineWidth === 10),
		);
		assert.ok(drewStroke(calls, "rgb(200, 0, 0)", 1, 1, 5, 1));
	});

	it("skips a railway whose provinces are all off-screen", function () {
		const a = province({ id: 1, centerOfMass: { x: 1, y: 1 } });
		const { canvasContext, calls } = recordingCanvasContext();
		renderSupplyRelated(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesById: {},
			}),
			emptyMap({
				provinces: [undefined, a],
				provincesCount: 2,
				railways: [{ provinces: [1], level: 2 }],
				railwaysCount: 1,
			}),
			canvasContext,
			0,
		);
		assert.ok(!calls.some((call) => call.method === "moveTo"));
	});

	it("paints a supply node as a square on a rendered province", function () {
		const a = province({ id: 1, centerOfMass: { x: 4, y: 6 } });
		const { canvasContext, calls } = recordingCanvasContext();
		renderSupplyRelated(
			context({
				viewPoint: identityViewPoint(),
				renderedProvincesById: { 1: a },
			}),
			emptyMap({
				provinces: [undefined, a],
				provincesCount: 2,
				supplyNodes: [{ province: 1, level: 1 }],
				supplyNodesCount: 1,
			}),
			canvasContext,
			0,
		);
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillRect" &&
					call.fillStyle === "rgb(200, 0, 0)" &&
					call.args[0] === -1 &&
					call.args[1] === 1 &&
					call.args[2] === 10 &&
					call.args[3] === 10,
			),
		);
	});

	describe("rivers", function () {
		const canvasPrototype = (window as any).HTMLCanvasElement.prototype;
		const originalGetContext = canvasPrototype.getContext;
		let rasterised: { width: number; height: number; data: Uint8ClampedArray }[];
		let hasContext: boolean;

		beforeEach(function () {
			rasterised = [];
			hasContext = true;
			canvasPrototype.getContext = function () {
				if (!hasContext) {
					return null;
				}
				return {
					createImageData: (width: number, height: number) => ({
						width,
						height,
						data: new Uint8ClampedArray(width * height * 4),
					}),
					putImageData: (imageData: any) => {
						rasterised.push(imageData);
					},
				};
			};
		});

		afterEach(function () {
			canvasPrototype.getContext = originalGetContext;
		});

		const warningsTopBar = {
			colorSet$: { value: "warnings" },
			warningFilter: { selectedValues$: { value: ["river"] } },
		} as unknown as TopBar;
		const riverWarning = {
			text: "river",
			source: [{ type: "river", index: 0, name: "r" }],
		};

		it("lays the river's colours out as RGBA over its bounding box", function () {
			const pixels = riverPixels(
				{
					boundingBox: { x: 3, y: 4, w: 3, h: 1 },
					colors: { "0": 0, "2": 1 },
					ends: [],
				},
				false,
			);
			assert.deepStrictEqual(
				Array.from(pixels),
				[0, 255, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255],
			);
		});

		it("colours a warned river's deep pixels as a warning and keeps its marks", function () {
			const pixels = riverPixels(
				{
					boundingBox: { x: 0, y: 0, w: 2, h: 1 },
					colors: { "0": 3, "1": 2 },
					ends: [],
				},
				true,
			);
			assert.deepStrictEqual(
				Array.from(pixels),
				[
					(waterWarning >> 16) & 0xff,
					(waterWarning >> 8) & 0xff,
					waterWarning & 0xff,
					255,
					255,
					252,
					0,
					255,
				],
			);
		});

		it("draws each river in view once, scaled over its bounding box", function () {
			const { canvasContext, calls } = recordingCanvasContext();
			renderRivers(
				context({ viewPoint: identityViewPoint() }),
				emptyMap({
					rivers: [
						{
							boundingBox: { x: 3, y: 4, w: 2, h: 1 },
							colors: { "0": 0 },
							ends: [],
						},
					],
				}),
				canvasContext,
				0,
			);
			const draws = calls.filter((call) => call.method === "drawImage");
			assert.strictEqual(draws.length, 1);
			assert.deepStrictEqual(draws[0]!.args.slice(1), [3, 4, 2, 1]);
			assert.strictEqual(draws[0]!.imageSmoothingEnabled, false);
			assert.strictEqual(canvasContext.imageSmoothingEnabled, true);
			assert.ok(!calls.some((call) => call.method === "fillRect"));
			assert.strictEqual(rasterised.length, 1);
			assert.deepStrictEqual(
				Array.from(rasterised[0]!.data),
				[0, 255, 0, 255, 0, 0, 0, 0],
			);
		});

		it("does not draw or rasterise a river out of view", function () {
			const { canvasContext, calls } = recordingCanvasContext();
			renderRivers(
				context({ viewPoint: identityViewPoint() }),
				emptyMap({
					rivers: [
						{
							boundingBox: { x: 0, y: 0, w: 1, h: 1 },
							colors: { "0": 0 },
							ends: [],
						},
					],
				}),
				canvasContext,
				8,
			);
			assert.ok(!calls.some((call) => call.method === "drawImage"));
			assert.strictEqual(rasterised.length, 0);
		});

		it("rasterises a river once per variant and reuses it", function () {
			const river = {
				boundingBox: { x: 0, y: 0, w: 1, h: 1 },
				colors: { "0": 3 },
				ends: [],
			};
			const worldMap = emptyMap({ rivers: [river], warnings: [riverWarning] });
			const { canvasContext, calls } = recordingCanvasContext();
			const plain = context({ viewPoint: identityViewPoint() });
			const warned = context({
				viewPoint: identityViewPoint(),
				topBar: warningsTopBar,
			});
			renderRivers(plain, worldMap, canvasContext, 0);
			renderRivers(warned, worldMap, canvasContext, 0);
			renderRivers(plain, worldMap, canvasContext, 0);
			renderRivers(warned, worldMap, canvasContext, 0);

			const images = calls
				.filter((call) => call.method === "drawImage")
				.map((call) => call.args[0]);
			assert.strictEqual(images.length, 4);
			assert.strictEqual(images[0], images[2]);
			assert.strictEqual(images[1], images[3]);
			assert.notStrictEqual(images[0], images[1]);
			assert.strictEqual(rasterised.length, 2);
			assert.deepStrictEqual(
				Array.from(rasterised[1]!.data),
				[0xc0, 0, 0, 255],
			);
		});

		it("smooths rivers when zoomed out", function () {
			const { canvasContext, calls } = recordingCanvasContext();
			renderRivers(
				context({
					viewPoint: { ...identityViewPoint(), scale: 0.5 } as ViewPoint,
				}),
				emptyMap({
					rivers: [
						{
							boundingBox: { x: 0, y: 0, w: 4, h: 2 },
							colors: { "0": 0 },
							ends: [],
						},
					],
				}),
				canvasContext,
				0,
			);
			const draw = calls.find((call) => call.method === "drawImage");
			assert.strictEqual(draw?.imageSmoothingEnabled, true);
			assert.deepStrictEqual(draw?.args.slice(3), [2, 1]);
		});

		it("skips drawing when the canvas has no 2D context", function () {
			hasContext = false;
			const { canvasContext, calls } = recordingCanvasContext();
			renderRivers(
				context({ viewPoint: identityViewPoint() }),
				emptyMap({
					rivers: [
						{
							boundingBox: { x: 0, y: 0, w: 1, h: 1 },
							colors: { "0": 0 },
							ends: [],
						},
					],
				}),
				canvasContext,
				0,
			);
			assert.ok(!calls.some((call) => call.method === "drawImage"));
			assert.strictEqual(canvasContext.imageSmoothingEnabled, true);
		});
	});

	it("fills the selected province in green and the hovered one in white", function () {
		const selected = province({
			id: 1,
			coverZones: [{ x: 0, y: 0, w: 2, h: 2 }],
		});
		const hovered = province({
			id: 2,
			coverZones: [{ x: 4, y: 0, w: 2, h: 2 }],
			boundingBox: { x: 4, y: 0, w: 2, h: 2 },
			edges: [],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "province" },
				selectedProvinceId$: { value: 1 },
				hoverProvinceId$: { value: 2 },
				display: { selectedValues$: { value: ["mousehighlight"] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				provinces: [undefined, selected, hovered],
				provincesCount: 3,
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillRect" &&
					call.fillStyle === "rgba(128, 255, 128, 0.7)",
			),
		);
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillRect" &&
					call.fillStyle === "rgba(255, 255, 255, 0.7)",
			),
		);
	});

	it("does not paint the hover highlight over the province that is already selected", function () {
		// The guard compared the two subjects, which are never the same object, so the selected
		// province was painted twice on every frame it was hovered.
		const selected = province({
			id: 1,
			coverZones: [{ x: 0, y: 0, w: 2, h: 2 }],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "province" },
				selectedProvinceId$: { value: 1 },
				hoverProvinceId$: { value: 1 },
				display: { selectedValues$: { value: ["mousehighlight"] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				provinces: [undefined, selected],
				provincesCount: 2,
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		const fills = calls.filter((call) => call.method === "fillRect");
		assert.ok(fills.some((call) => call.fillStyle === "rgba(128, 255, 128, 0.7)"));
		assert.ok(!fills.some((call) => call.fillStyle === "rgba(255, 255, 255, 0.7)"));
	});

	it("does not hover-highlight when mousehighlight is off", function () {
		const hovered = province({
			id: 2,
			coverZones: [{ x: 3, y: 0, w: 2, h: 2 }],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "province" },
				selectedProvinceId$: { value: undefined },
				hoverProvinceId$: { value: 2 },
				display: { selectedValues$: { value: [] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				provinces: [undefined, undefined, hovered],
				provincesCount: 3,
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		assert.ok(!calls.some((call) => call.method === "fillRect"));
	});

	it("writes the hovered province id on the tooltip", function () {
		const hovered = province({ id: 2, type: "land", terrain: "plains" });
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "province" },
				selectedProvinceId$: { value: undefined },
				hoverProvinceId$: { value: 2 },
				display: { selectedValues$: { value: ["tooltip"] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				height: 8,
				provinces: [undefined, undefined, hovered],
				provincesCount: 3,
				continents: ["", "Europe"],
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillText" &&
					String(call.args[0]).includes("Province=2"),
			),
		);
	});

	it("fills every province in the selected state", function () {
		const p1 = province({
			id: 1,
			coverZones: [{ x: 0, y: 0, w: 2, h: 2 }],
		});
		const p2 = province({
			id: 2,
			coverZones: [{ x: 4, y: 0, w: 2, h: 2 }],
			boundingBox: { x: 4, y: 0, w: 2, h: 2 },
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "state" },
				hoverStateId$: { value: undefined },
				selectedStateId$: { value: 1 },
				display: { selectedValues$: { value: [] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				provinces: [undefined, p1, p2],
				provincesCount: 3,
				states: [undefined, { id: 1, provinces: [1, 2] }],
				statesCount: 2,
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		const green = calls.filter(
			(call) =>
				call.method === "fillRect" &&
				call.fillStyle === "rgba(128, 255, 128, 0.7)",
		);
		assert.strictEqual(green.length, 2);
	});

	it("fills adjacent provinces at a lower alpha when hovering", function () {
		const neighbour = province({
			id: 1,
			coverZones: [{ x: 0, y: 0, w: 2, h: 2 }],
		});
		const hovered = province({
			id: 2,
			coverZones: [{ x: 4, y: 0, w: 2, h: 2 }],
			boundingBox: { x: 4, y: 0, w: 2, h: 2 },
			edges: [{ to: 1, type: "", path: [] } as any],
		});
		const { canvasContext, calls } = recordingCanvasContext();
		renderHoverSelectionByViewMode({
			backCanvasContext: canvasContext,
			viewPoint: identityViewPoint(),
			topBar: {
				viewMode$: { value: "province" },
				selectedProvinceId$: { value: undefined },
				hoverProvinceId$: { value: 2 },
				display: { selectedValues$: { value: ["mousehighlight"] } },
			} as unknown as TopBar,
			worldMap: emptyMap({
				width: 8,
				provinces: [undefined, neighbour, hovered],
				provincesCount: 3,
			}),
			cursorX: 10,
			cursorY: 10,
			canvasWidth: 400,
			canvasHeight: 400,
		});
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillRect" &&
					call.fillStyle === "rgba(255, 255, 255, 0.3)",
			),
		);
	});

	it("paints loading text below the top bar", function () {
		const { canvasContext, calls } = recordingCanvasContext();
		renderLoadingText(canvasContext, "Loading");
		assert.ok(
			calls.some(
				(call) => call.method === "fillRect" && call.args[1] === topBarHeight,
			),
		);
		assert.ok(
			calls.some(
				(call) =>
					call.method === "fillText" &&
					call.args[0] === "Loading" &&
					call.args[1] === 10 &&
					call.args[2] === 10 + topBarHeight,
			),
		);
	});
});

describe("webview/worldmap/colors extra sets", function () {
	it("uses the owner country colour", function () {
		const p = province({ id: 1 });
		assert.strictEqual(
			getColorByColorSet(
				"country",
				p,
				emptyMap({
					states: [undefined, { id: 1, owner: "GER", provinces: [1] }],
					statesCount: 2,
					countries: [{ tag: "GER", color: 0x112233 }],
				}),
				context({ provinceToState: { 1: 1 } }),
			),
			0x112233,
		);
	});

	it("resolves the owner while the countries array still has holes", function () {
		assert.strictEqual(
			getColorByColorSet(
				"country",
				province({ id: 1 }),
				emptyMap({
					states: [undefined, { id: 1, owner: "GER", provinces: [1] }],
					statesCount: 2,
					countries: [undefined, { tag: "GER", color: 0x112233 }],
				}),
				context({ provinceToState: { 1: 1 } }),
			),
			0x112233,
		);
	});

	it("builds the tag to colour table once per render context", function () {
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, owner: "GER", provinces: [1] },
				{ id: 2, owner: "FRA", provinces: [2] },
			],
			statesCount: 3,
			countries: [
				{ tag: "GER", color: 0x112233 },
				{ tag: "FRA", color: 0x445566 },
			],
		});
		const ctx = context({ provinceToState: { 1: 1, 2: 2 } });
		assert.strictEqual(
			getColorByColorSet("country", province({ id: 1 }), map, ctx),
			0x112233,
		);
		const table = ctx.extraState;
		assert.deepStrictEqual(table, { GER: 0x112233, FRA: 0x445566 });
		assert.strictEqual(
			getColorByColorSet("country", province({ id: 2 }), map, ctx),
			0x445566,
		);
		assert.strictEqual(ctx.extraState, table);
	});

	it("falls back when the owner country is missing", function () {
		assert.strictEqual(
			getColorByColorSet(
				"country",
				province({ id: 1, type: "land" }),
				emptyMap({
					states: [undefined, { id: 1, owner: "ZZZ", provinces: [1] }],
					statesCount: 2,
					countries: [],
				}),
				context({ provinceToState: { 1: 1 } }),
			),
			0,
		);
	});

	it("uses the named terrain colour", function () {
		assert.strictEqual(
			getColorByColorSet(
				"terrain",
				province({ terrain: "plains" }),
				emptyMap({
					terrains: [
						{ name: "plains", color: 0x445566, isNaval: false, file: "" },
					],
				}),
				context(),
			),
			0x445566,
		);
	});

	it("uses naval terrain for a sea province", function () {
		assert.strictEqual(
			getColorByColorSet(
				"terrain",
				province({ id: 1, type: "sea", terrain: "plains" }),
				emptyMap({
					terrains: [
						{ name: "plains", color: 0x445566, isNaval: false, file: "" },
						{ name: "ocean", color: 0x0000aa, isNaval: true, file: "" },
					],
					strategicRegions: [
						undefined,
						{ id: 1, provinces: [1], navalTerrain: "ocean" },
					],
					strategicRegionsCount: 2,
				}),
				context({ provinceToStrategicRegion: { 1: 1 } }),
			),
			0x0000aa,
		);
	});

	it("uses the land default for continent 0", function () {
		assert.strictEqual(
			getColorByColorSet(
				"continent",
				province({ type: "land", continent: 0 }),
				emptyMap(),
				context(),
			),
			0,
		);
	});

	it("maps max manpower to red and zero manpower to green", function () {
		const hot = province({ id: 1, type: "land" });
		const cold = province({ id: 2, type: "land" });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1], manpower: 32 },
				{ id: 2, provinces: [2], manpower: 0 },
			],
			statesCount: 3,
		});
		const renderContext = context({ provinceToState: { 1: 1, 2: 2 } });
		assert.strictEqual(
			getColorByColorSet("manpower", hot, map, renderContext),
			0xff0000,
		);
		assert.strictEqual(
			getColorByColorSet("manpower", cold, map, renderContext),
			0x00ff00,
		);
	});

	it("maps mid manpower through the yellow GYR stop", function () {
		const mid = province({ id: 2, type: "land" });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1], manpower: 32 },
				{ id: 2, provinces: [2], manpower: 1 },
			],
			statesCount: 3,
		});
		assert.strictEqual(
			getColorByColorSet(
				"manpower",
				mid,
				map,
				context({ provinceToState: { 1: 1, 2: 2 } }),
			),
			0xffff00,
		);
	});

	it("treats negative manpower as zero on the GYR scale", function () {
		const negative = province({ id: 2, type: "land" });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1], manpower: 32 },
				{ id: 2, provinces: [2], manpower: -5 },
			],
			statesCount: 3,
		});
		assert.strictEqual(
			getColorByColorSet(
				"manpower",
				negative,
				map,
				context({ provinceToState: { 1: 1, 2: 2 } }),
			),
			0x00ff00,
		);
	});

	it("maps the highest victory point to white and a missing one to near-black", function () {
		const scored = province({ id: 1 });
		const blank = province({ id: 2 });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1, 2], victoryPoints: { 1: 100 } },
			],
			statesCount: 2,
		});
		const renderContext = context({ provinceToState: { 1: 1, 2: 1 } });
		assert.strictEqual(
			getColorByColorSet("victorypoint", scored, map, renderContext),
			0xffffff,
		);
		assert.strictEqual(
			getColorByColorSet("victorypoint", blank, map, renderContext),
			0x080808,
		);
	});

	it("maps max resources to red and none to green", function () {
		const rich = province({ id: 1, type: "land" });
		const poor = province({ id: 2, type: "land" });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1], resources: { steel: 32 } },
				{ id: 2, provinces: [2], resources: {} },
			],
			statesCount: 3,
		});
		const renderContext = context({ provinceToState: { 1: 1, 2: 2 } });
		assert.strictEqual(
			getColorByColorSet("resources", rich, map, renderContext),
			0xff0000,
		);
		assert.strictEqual(
			getColorByColorSet("resources", poor, map, renderContext),
			0x00ff00,
		);
	});

	it("keeps a sea province on the water default under resources", function () {
		assert.strictEqual(
			getColorByColorSet(
				"resources",
				province({ type: "sea" }),
				emptyMap({
					states: [undefined, { id: 1, provinces: [1], resources: { steel: 8 } }],
					statesCount: 2,
				}),
				context({ provinceToState: { 1: 1 } }),
			),
			0x1010b0,
		);
	});

	it("maps supply value linearly onto the GYR scale", function () {
		const full = province({ id: 1, type: "land" });
		const half = province({ id: 2, type: "land" });
		const empty = province({ id: 3, type: "land" });
		const map = emptyMap({
			states: [
				undefined,
				{ id: 1, provinces: [1] },
				{ id: 2, provinces: [2] },
				{ id: 3, provinces: [3] },
			],
			statesCount: 4,
			supplyAreas: [
				undefined,
				{ id: 1, states: [1], value: 10 },
				{ id: 2, states: [2], value: 5 },
				{ id: 3, states: [3], value: 0 },
			],
			supplyAreasCount: 4,
		});
		const renderContext = context({
			provinceToState: { 1: 1, 2: 2, 3: 3 },
			stateToSupplyArea: { 1: 1, 2: 2, 3: 3 },
		});
		assert.strictEqual(
			getColorByColorSet("supplyvalue", full, map, renderContext),
			0xff0000,
		);
		assert.strictEqual(
			getColorByColorSet("supplyvalue", half, map, renderContext),
			0xffff00,
		);
		assert.strictEqual(
			getColorByColorSet("supplyvalue", empty, map, renderContext),
			0x00ff00,
		);
	});

	it("keeps a sea province on the water default under supply value", function () {
		assert.strictEqual(
			getColorByColorSet(
				"supplyvalue",
				province({ type: "sea" }),
				emptyMap({
					supplyAreas: [undefined, { id: 1, states: [1], value: 10 }],
					supplyAreasCount: 2,
				}),
				context(),
			),
			0x1010b0,
		);
	});
});
