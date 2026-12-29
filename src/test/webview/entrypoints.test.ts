import { canvasCalls, postedMessages, resetWebviewState, takePostedMessages } from "./setup";
import * as assert from "assert";
import { vscode } from "../../../webviewsrc/util/vscode";
import { feLocalize } from "../../../webviewsrc/util/i18n";
import { iconButtonHtml, IconActionId } from "../../previewdef/toolbaricons";

type Listener = (event: Event) => unknown;
type CapturedListeners = Record<string, Listener[]>;
type Entrypoint = "gfx" | "techtree" | "guipreview" | "worldmap";

function captureEntrypoint(name: Entrypoint): CapturedListeners {
	const captured: CapturedListeners = {};
	const originalAddEventListener = window.addEventListener;
	(window as any).addEventListener = (type: string, listener: Listener) => {
		(captured[type] ??= []).push(listener);
	};
	try {
		switch (name) {
			case "gfx":
				require("../../../webviewsrc/gfx");
				break;
			case "techtree":
				require("../../../webviewsrc/techtree");
				break;
			case "guipreview":
				require("../../../webviewsrc/guipreview");
				break;
			case "worldmap":
				require("../../../webviewsrc/worldmap/index");
				break;
		}
	} finally {
		(window as any).addEventListener = originalAddEventListener;
	}
	return captured;
}

function run(captured: CapturedListeners, type: string, event: Event): void {
	for (const listener of captured[type] ?? []) {
		listener(event);
	}
}

function runMessage(captured: CapturedListeners, data: unknown): void {
	run(
		captured,
		"message",
		new (window as any).MessageEvent("message", { data }),
	);
}

function withQuietScrolling<T>(fn: () => T): T {
	const originalScroll = window.scroll;
	const originalScrollTo = window.scrollTo;
	(window as any).scroll = () => undefined;
	(window as any).scrollTo = () => undefined;
	try {
		return fn();
	} finally {
		(window as any).scroll = originalScroll;
		(window as any).scrollTo = originalScrollTo;
	}
}

function withImmediateAnimationFrames<T>(fn: () => T): T {
	const originalRequestAnimationFrame = (globalThis as any).requestAnimationFrame;
	(globalThis as any).requestAnimationFrame = (callback: (time: number) => void) => {
		callback(0);
		return 0;
	};
	try {
		return fn();
	} finally {
		(globalThis as any).requestAnimationFrame = originalRequestAnimationFrame;
	}
}

// The shared post log, emptied first and handed over live, so an assertion inside `fn` sees
// everything posted up to that point.
function withPosts<T>(fn: (posts: unknown[]) => T): T {
	takePostedMessages();
	return fn(postedMessages);
}

function withoutWindowListeners<T>(fn: () => T): T {
	const originalAddEventListener = window.addEventListener;
	(window as any).addEventListener = () => undefined;
	try {
		return fn();
	} finally {
		(window as any).addEventListener = originalAddEventListener;
	}
}

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	id?: string,
	className?: string,
): HTMLElementTagNameMap[K] {
	const result = document.createElement(tag);
	if (id) {
		result.id = id;
	}
	if (className) {
		result.className = className;
	}
	return result;
}

// A toolbar button as the host renders it, icon and state attribute included, so a test can see
// the webview bring both in line with the state.
function iconButton(id: IconActionId, domId: string, on?: boolean): HTMLButtonElement {
	const template = document.createElement("template");
	template.innerHTML = iconButtonHtml(id, feLocalize, { domId, on });
	return template.content.firstElementChild as HTMLButtonElement;
}

function iconName(button: HTMLElement): string | undefined {
	return Array.from(button.querySelector("i")?.classList ?? [])
		.find((c) => c.startsWith("codicon-"))
		?.substring("codicon-".length);
}

function addSelectOption(
	select: HTMLSelectElement,
	value: string,
	text: string,
	enablesupplyarea?: string,
): void {
	const option = element("option");
	option.value = value;
	option.textContent = text;
	if (enablesupplyarea) {
		option.setAttribute("enablesupplyarea", enablesupplyarea);
	}
	select.append(option);
}

function addDivOption(
	parent: HTMLDivElement,
	value: string,
	enablesupplyarea?: string,
): void {
	const option = element("div");
	option.className = "option";
	option.setAttribute("value", value);
	if (enablesupplyarea) {
		option.setAttribute("enablesupplyarea", enablesupplyarea);
	}
	parent.append(option);
}

function installGfxShell(): void {
	document.body.replaceChildren();
	const filter = element("input", "filter");
	const styles = element("style", "gfx-server-styles");
	styles.textContent = ".old {}";
	const list = element("div", "gfx-image-list");
	for (const id of ["KeepMe", "other"]) {
		const sprite = element("div", id, "spriteTypePreview");
		list.append(sprite);
	}
	document.body.append(filter, styles, list);
}

// `countries` and `country` are what the host injects for the country dropdown; leaving them out is
// the country-icon setting being off, which is what every test but the country ones wants.
function installTechShell(
	countries: Record<string, { tag: string; label: string }[]> = {},
	country = "",
): void {
	document.body.replaceChildren();
	const folders = element("select", "folderSelector");
	addSelectOption(folders, "techfolder_a", "A");
	const refresh = element("button", "refresh");
	const styles = element("style", "tech-server-styles");
	styles.textContent = ".old {}";
	const content = element("div", "techtreecontent");
	for (const id of ["techfolder_a", "techfolder_b"]) {
		content.append(element("div", id, "techfolder"));
	}
	document.body.append(folders, refresh, styles, content);
	(window as any).techCountries = countries;
	(window as any).techCountry = country;
}

function installTechCountryShell(
	countries: Record<string, { tag: string; label: string }[]>,
	country = "",
): void {
	installTechShell(countries, country);
	const select = element("select", "tech-country");
	addSelectOption(select, "", "Generic");
	document.body.append(select);
}

function countryOptions(): string[] {
	const select = document.getElementById("tech-country") as HTMLSelectElement;
	return Array.from(select.options).map((o) => o.value);
}

function guiWindow(name: string): HTMLDivElement {
	const win = element("div", undefined, "childcontainerwindow_" + name);
	win.dataset.windowName = name;
	return win;
}

function installGuiShell(): void {
	document.body.replaceChildren();
	const folders = element("select", "folderSelector");
	addSelectOption(folders, "containerwindow_main", "Main");
	const container = element(
		"div",
		"containerwindow_main",
		"containerwindow containerwindow_main",
	);
	const mainContent = element("div", "mainContent");
	const visibilityContent = element("div", "toggleVisibilityContent");
	visibilityContent.append(element("div", "toggleVisibilityContentInner"));
	const toggle = iconButton("containerWindows", "toggleVisibility", false);
	const root = guiWindow("main");
	root.append(guiWindow("Child"));
	container.append(root);
	document.body.append(
		folders,
		container,
		mainContent,
		visibilityContent,
		toggle,
	);
}

function installWorldMapShell(): void {
	document.body.replaceChildren();
	const viewmode = element("select", "viewmode");
	addSelectOption(viewmode, "province", "Province");
	addSelectOption(viewmode, "supplyarea", "Supply area", "true");
	const colorset = element("select", "colorset");
	addSelectOption(colorset, "provinceid", "Province ID");
	addSelectOption(colorset, "supplyareaid", "Supply area ID", "true");
	const display = element("div", "display", "select multiple-select");
	display.append(element("span", undefined, "value"));
	addDivOption(display, "edge");
	addDivOption(display, "supply", "false");
	const warningFilter = element(
		"div",
		"warningfilter",
		"select multiple-select",
	);
	warningFilter.append(element("span", undefined, "value"));
	addDivOption(warningFilter, "province");
	addDivOption(warningFilter, "supplyarea", "true");
	const searchBox = element("input", "searchbox");
	const search = element("button", "search");
	const refresh = element("button", "refresh");
	const exportButton = element("button", "export");
	const showWarnings = iconButton("showWarnings", "show-warnings", false);
	const open = element("button", "open");
	const warningsContainer = element("div", "warnings-container");
	const warnings = element("textarea", "warnings");
	const canvas = element("canvas", "main-canvas");
	document.body.append(
		viewmode,
		colorset,
		display,
		warningFilter,
		searchBox,
		search,
		refresh,
		exportButton,
		showWarnings,
		open,
		warningsContainer,
		warnings,
		canvas,
	);
}

// The four card previews restore their filter selection at module scope, from a list declared
// further down the same file. In the bundler's ESM output that read lands in the list's temporal
// dead zone and the entry throws before it registers anything, so the reader gets the
// host-rendered toolbar over an empty canvas and nothing else. These tests compile to commonjs,
// where the same read is a property access that answers `undefined` rather than throwing -- which
// is why a green suite shipped it. What reaches the failure here is a selection already being
// stored: readFilterList then calls `.filter` on the list it was handed.
type CardEntrypoint =
	| "ideapreview"
	| "eventtree"
	| "characterpreview"
	| "decisiontree";

// The state key each one remembers its selection under, with a value that is one of its filters.
const cardEntrypointState: Record<CardEntrypoint, Record<string, unknown>> = {
	ideapreview: { ideaFilters: ["laws"] },
	eventtree: { eventFilters: ["mtth"] },
	characterpreview: { characterFilters: ["traits"] },
	decisiontree: { decisionFilters: ["missions"] },
};

// Re-evaluates one entry's module body. Each of these is already required at file scope by its own
// test file, so without dropping the cache entry the require below would hand back the instance
// that was built when nothing was stored and evaluate nothing at all.
function reloadCardEntrypoint(name: CardEntrypoint): void {
	const paths: Record<CardEntrypoint, string> = {
		ideapreview: require.resolve("../../../webviewsrc/ideapreview"),
		eventtree: require.resolve("../../../webviewsrc/eventtree"),
		characterpreview: require.resolve("../../../webviewsrc/characterpreview"),
		decisiontree: require.resolve("../../../webviewsrc/decisiontree"),
	};
	delete require.cache[paths[name]];
	withoutWindowListeners(() => {
		switch (name) {
			case "ideapreview":
				require("../../../webviewsrc/ideapreview");
				break;
			case "eventtree":
				require("../../../webviewsrc/eventtree");
				break;
			case "characterpreview":
				require("../../../webviewsrc/characterpreview");
				break;
			case "decisiontree":
				require("../../../webviewsrc/decisiontree");
				break;
		}
	});
}

resetWebviewState();
const gfx = captureEntrypoint("gfx");
const techtree = captureEntrypoint("techtree");
const guipreview = captureEntrypoint("guipreview");
const worldmap = captureEntrypoint("worldmap");

describe("webview entrypoints", () => {
	beforeEach(() => {
		resetWebviewState();
		document.body.replaceChildren();
	});

	it("restores the GFX filter and applies an in-place update", () => {
		installGfxShell();
		vscode.setState({ filter: "keep" });

		withQuietScrolling(() => run(gfx, "load", new Event("load")));

		assert.strictEqual(
			(document.getElementById("filter") as HTMLInputElement).value,
			"keep",
		);
		assert.strictEqual(
			(document.getElementById("KeepMe") as HTMLDivElement).style.display,
			"inline-block",
		);
		assert.strictEqual(
			(document.getElementById("other") as HTMLDivElement).style.display,
			"none",
		);

		runMessage(gfx, {
			type: "updateBody",
			styleCss: ".new {}",
			data: {
				contentHtml: '<div class="spriteTypePreview" id="KeepNew"></div>',
			},
		});

		assert.strictEqual(
			document.getElementById("gfx-server-styles")?.textContent,
			".new {}",
		);
		assert.strictEqual(
			(document.getElementById("KeepNew") as HTMLDivElement).style.display,
			"inline-block",
		);
	});

	it("filters the GFX sprites on input and shows them all again when cleared", () => {
		installGfxShell();
		withQuietScrolling(() => run(gfx, "load", new Event("load")));
		const filter = document.getElementById("filter") as HTMLInputElement;
		const display = (id: string) =>
			(document.getElementById(id) as HTMLDivElement).style.display;

		filter.value = "keep";
		filter.dispatchEvent(new Event("input"));
		assert.strictEqual(display("KeepMe"), "inline-block");
		assert.strictEqual(display("other"), "none");

		filter.value = "";
		filter.dispatchEvent(new Event("input"));
		assert.strictEqual(display("KeepMe"), "inline-block");
		assert.strictEqual(display("other"), "inline-block");
	});

	it("wires GFX navigators when the page loads", () => {
		installGfxShell();
		const navigator = document.getElementById("KeepMe")!;
		navigator.classList.add("navigator");
		navigator.setAttribute("start", "5");
		navigator.setAttribute("end", "10");
		navigator.setAttribute("file", "test.txt");

		withPosts((posts) => {
			withQuietScrolling(() => run(gfx, "load", new Event("load")));
			const space = new KeyboardEvent("keydown", {
				code: "Space",
				cancelable: true,
			});
			navigator.dispatchEvent(space);

			assert.strictEqual(space.defaultPrevented, true);
			assert.deepStrictEqual(posts, [
				{ command: "navigate", start: 5, end: 10, file: "test.txt" },
			]);
		});
	});

	it("asks the host to reload when the GFX update target is absent", () => {
		installGfxShell();
		document.getElementById("gfx-image-list")!.remove();

		withPosts((posts) => {
			runMessage(gfx, { type: "updateBody", data: { contentHtml: "" } });
			assert.deepStrictEqual(posts, [{ command: "reload" }]);
		});
	});

	for (const id of ["techtreecontent", "folderSelector"]) {
		it(`asks the host to reload when the technology page has no #${id}`, () => {
			installTechShell();
			document.getElementById(id)!.remove();

			withPosts((posts) => {
				runMessage(techtree, { type: "updateBody", data: {} });
				assert.deepStrictEqual(posts, [{ command: "reload" }]);
			});
		});
	}

	it("keeps the technology folder selection while replacing its content", () => {
		installTechShell();
		vscode.setState({ folder: "techfolder_a" });

		withQuietScrolling(() => run(techtree, "load", new Event("load")));
		runMessage(techtree, {
			type: "updateBody",
			styleCss: ".new {}",
			data: {
				folders: ["b"],
				folderOptionsHtml: '<option value="techfolder_b">B</option>',
				contentHtml: '<div class="techfolder" id="techfolder_b"></div>',
			},
		});

		assert.strictEqual(
			(document.getElementById("folderSelector") as HTMLSelectElement).value,
			"techfolder_b",
		);
		assert.strictEqual(
			document.getElementById("tech-server-styles")?.textContent,
			".new {}",
		);
		assert.strictEqual(
			(document.getElementById("techfolder_b") as HTMLDivElement).style.display,
			"block",
		);
	});

	// The tree is drawn on the host, so the country dropdown is the one control here that cannot apply
	// itself: it tells the host which country to draw and the host sends the markup back. These cover
	// the page keeping that dropdown honest -- listing the countries with art for the folder on
	// screen, never losing the reader's choice, and reporting it once.
	const techCountries = {
		a: [
			{ tag: "GER", label: "Germany (GER)" },
			{ tag: "USA", label: "United States (USA)" },
		],
		b: [{ tag: "SOV", label: "Soviet Union (SOV)" }],
	};

	it("lists the countries with art for the folder on screen, and restores the stored choice", () => {
		installTechCountryShell(techCountries, "USA");
		vscode.setState({ folder: "techfolder_a" });

		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		assert.deepStrictEqual(countryOptions(), ["", "GER", "USA"]);
		assert.strictEqual(
			(document.getElementById("tech-country") as HTMLSelectElement).value,
			"USA",
		);
	});

	it("re-lists on a folder change, carrying a choice the new folder has no art for", () => {
		installTechCountryShell(techCountries, "USA");
		addSelectOption(
			document.getElementById("folderSelector") as HTMLSelectElement,
			"techfolder_b",
			"B",
		);
		vscode.setState({ folder: "techfolder_a" });
		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		const folders = document.getElementById(
			"folderSelector",
		) as HTMLSelectElement;
		folders.value = "techfolder_b";
		folders.dispatchEvent(new Event("change"));

		// USA has no art in this folder, but dropping it would silently disagree with the host, which
		// is still drawing the tree for USA.
		assert.deepStrictEqual(countryOptions(), ["", "SOV", "USA"]);
		assert.strictEqual(
			(document.getElementById("tech-country") as HTMLSelectElement).value,
			"USA",
		);
	});

	it("tells the host once when the reader picks a country", () => {
		installTechCountryShell(techCountries, "");
		vscode.setState({ folder: "techfolder_a" });
		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		withPosts((posts) => {
			const country = document.getElementById(
				"tech-country",
			) as HTMLSelectElement;
			country.value = "GER";
			country.dispatchEvent(new Event("change"));

			assert.deepStrictEqual(posts, [
				{
					command: "setPreviewOption",
					key: "technology.country",
					value: "GER",
				},
			]);
		});
	});

	it("re-lists from an in-place update that carries new countries", () => {
		installTechCountryShell(techCountries, "GER");
		vscode.setState({ folder: "techfolder_a" });
		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		withPosts((posts) => {
			runMessage(techtree, {
				type: "updateBody",
				data: {
					folders: ["a"],
					countries: { a: [{ tag: "USA", label: "United States (USA)" }] },
				},
			});

			assert.deepStrictEqual(countryOptions(), ["", "USA", "GER"]);
			// The update is the host answering an edit, not the reader choosing again.
			assert.deepStrictEqual(posts, []);
		});
	});

	it("follows the country the host says it drew", () => {
		// The host drops a stored tag no folder in the file has art for. Without hearing that, the page
		// re-adds it and the selector claims a country the tree is drawn generic for.
		installTechCountryShell(techCountries, "FRA");
		vscode.setState({ folder: "techfolder_a" });
		withQuietScrolling(() => run(techtree, "load", new Event("load")));
		assert.deepStrictEqual(countryOptions(), ["", "GER", "USA", "FRA"]);

		runMessage(techtree, {
			type: "updateBody",
			data: { folders: ["a"], countries: techCountries, country: "" },
		});

		assert.deepStrictEqual(countryOptions(), ["", "GER", "USA"]);
		assert.strictEqual(
			(document.getElementById("tech-country") as HTMLSelectElement).value,
			"",
		);
	});

	it("keeps the reader's choice when an update carries no country", () => {
		installTechCountryShell(techCountries, "USA");
		vscode.setState({ folder: "techfolder_a" });
		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		runMessage(techtree, {
			type: "updateBody",
			data: { folders: ["a"], countries: techCountries },
		});

		assert.strictEqual(
			(document.getElementById("tech-country") as HTMLSelectElement).value,
			"USA",
		);
	});

	it("leaves the page alone when the country setting is off", () => {
		installTechShell();
		vscode.setState({ folder: "techfolder_a" });

		withQuietScrolling(() => run(techtree, "load", new Event("load")));

		assert.strictEqual(document.getElementById("tech-country"), null);
	});

	it("restores GUI visibility and persists child-window changes", () => {
		installGuiShell();
		withQuietScrolling(() => run(guipreview, "load", new Event("load")));

		const toggle = document.getElementById(
			"toggleVisibility",
		) as HTMLButtonElement;
		const mainContent = document.getElementById(
			"mainContent",
		) as HTMLDivElement;
		assert.strictEqual(toggle.disabled, false);
		assert.strictEqual(mainContent.style.marginTop, "40px");
		assert.strictEqual(toggle.getAttribute("aria-pressed"), "false");
		assert.strictEqual(iconName(toggle), "eye-closed");

		toggle.dispatchEvent(new Event("click"));
		assert.strictEqual(mainContent.style.marginTop, "240px");
		assert.strictEqual(toggle.getAttribute("aria-pressed"), "true");
		assert.strictEqual(iconName(toggle), "eye");
		assert.strictEqual(
			(document.getElementById("toggleVisibilityContent") as HTMLDivElement)
				.style.display,
			"block",
		);

		const child = document.querySelector<HTMLInputElement>("#toggleVisibilityContentInner input")!;
		child.checked = false;
		child.dispatchEvent(new Event("change"));
		assert.strictEqual(
			(document.querySelector('[data-window-name="Child"]') as HTMLDivElement)
				.style.display,
			"none",
		);
		assert.deepStrictEqual(Object.values(vscode.getState().containerWindowVisibilities), [false]);
		withQuietScrolling(() => run(guipreview, "load", new Event("load")));
		assert.strictEqual(document.querySelector<HTMLInputElement>("#toggleVisibilityContentInner input")?.checked, false);

		installGuiShell();
		const selector = document.querySelector<HTMLSelectElement>("#folderSelector")!;
		selector.options[0]!.value = "containerwindow_renamed";
		const renamed = document.querySelector<HTMLDivElement>("#containerwindow_main")!;
		renamed.id = "containerwindow_renamed";
		withQuietScrolling(() => run(guipreview, "load", new Event("load")));
		assert.strictEqual(vscode.getState().folder, "containerwindow_renamed");
		assert.strictEqual(renamed.style.display, "block");
		assert.strictEqual(document.querySelector<HTMLInputElement>("#toggleVisibilityContentInner input")?.checked, true);
	});

	it("toggles GUI descendants without changing prefix siblings or a second occurrence of the same name", () => {
		installGuiShell();
		const container = document.getElementById(
			"containerwindow_main",
		) as HTMLDivElement;
		const battle = guiWindow("battle");
		const map = guiWindow("map");
		battle.append(map);
		const reserve = guiWindow("battle_reserve");
		const sameName = guiWindow("battle");
		const battleplan = guiWindow("battleplan");
		container.firstElementChild!.replaceChildren(battle, reserve, sameName, battleplan);
		withQuietScrolling(() => run(guipreview, "load", new Event("load")));

		const boxes = document.querySelectorAll<HTMLInputElement>("#toggleVisibilityContentInner input");
		const windows = [battle, map, reserve, sameName, battleplan];
		assert.strictEqual(boxes.length, windows.length);
		const setChecked = (index: number, checked: boolean) => {
			boxes[index]!.checked = checked;
			boxes[index]!.dispatchEvent(new Event("change"));
		};
		const check = (...visible: boolean[]) => {
			assert.deepStrictEqual(Array.from(boxes, box => box.checked), visible);
			assert.deepStrictEqual(windows.map(win => win.style.display), visible.map(v => v ? "block" : "none"));
		};
		setChecked(0, false);
		check(false, false, true, true, true);
		setChecked(3, false);
		setChecked(1, true);
		check(true, true, true, false, true);
		setChecked(2, false);
		check(true, true, false, false, true);
	});

	it("starts the world-map loader and hides supply-area controls when disabled", () => {
		installWorldMapShell();
		(window as any).__enableSupplyArea = false;

		withImmediateAnimationFrames(() => {
			withPosts((posts) => {
				withoutWindowListeners(() =>
					withQuietScrolling(() => run(worldmap, "load", new Event("load"))),
				);
				assert.ok(
					posts.some((message) => (message as any).command === "loaded"),
				);
			});
			assert.strictEqual(
				document.querySelectorAll('[enablesupplyarea="true"]').length,
				0,
			);
			const mainCanvas = document.getElementById(
				"main-canvas",
			) as HTMLCanvasElement;
			assert.ok(
				canvasCalls(mainCanvas).some((call) => call.method === "drawImage"),
			);

			// The warning list button says whether the list is open.
			const showWarnings = document.getElementById("show-warnings") as HTMLButtonElement;
			assert.strictEqual(showWarnings.getAttribute("aria-pressed"), "false");
			showWarnings.dispatchEvent(new Event("click"));
			assert.strictEqual(showWarnings.getAttribute("aria-pressed"), "true");
			showWarnings.dispatchEvent(new Event("click"));
			assert.strictEqual(showWarnings.getAttribute("aria-pressed"), "false");
		});
	});

	// Issue #739: the flag the page starts with lives only in its HTML, so an open panel's toolbar
	// could not follow the setting. The host pushes enableSupplyArea messages both ways; the
	// options are rebuilt to and from their original elements, never destroyed.
	const supplyAreaOptionCounts = () => ({
		required: document.querySelectorAll('[enablesupplyarea="true"]').length,
		forbidden: document.querySelectorAll('[enablesupplyarea="false"]').length,
		selectValues: ["viewmode", "colorset"].map((id) =>
			Array.from(
				(document.getElementById(id) as HTMLSelectElement).options,
			).map((o) => o.value),
		),
	});

	it("restores the supply-area options and hides them again as the host pushes the setting", () => {
		installWorldMapShell();
		(window as any).__enableSupplyArea = false;

		withImmediateAnimationFrames(() => {
			withoutWindowListeners(() =>
				withQuietScrolling(() => run(worldmap, "load", new Event("load"))),
			);

			// Disabled at first: the supply-area options are hidden, and Show Supply, which is only
			// for mods that predate supply areas, is listed.
			assert.deepStrictEqual(supplyAreaOptionCounts(), {
				required: 0,
				forbidden: 1,
				selectValues: [["province"], ["provinceid"]],
			});

			withPosts((posts) => {
				runMessage(worldmap, { command: "enablesupplyarea", data: true });

				assert.deepStrictEqual(posts, [], "applying the flag posts nothing");
				assert.deepStrictEqual(supplyAreaOptionCounts(), {
					required: 3,
					forbidden: 0,
					selectValues: [
						["province", "supplyarea"],
						["provinceid", "supplyareaid"],
					],
				});
			});

			// And back off, after the restore — the direction the page could not do at all.
			withPosts((posts) => {
				runMessage(worldmap, { command: "enablesupplyarea", data: false });

				assert.deepStrictEqual(posts, []);
				assert.deepStrictEqual(supplyAreaOptionCounts(), {
					required: 0,
					forbidden: 1,
					selectValues: [["province"], ["provinceid"]],
				});
			});
		});
	});

	it("moves the view mode and color set off a control the setting took away", () => {
		installWorldMapShell();
		(window as any).__enableSupplyArea = true;

		withImmediateAnimationFrames(() => {
			withoutWindowListeners(() =>
				withQuietScrolling(() => run(worldmap, "load", new Event("load"))),
			);

			const viewmode = document.getElementById("viewmode") as HTMLSelectElement;
			viewmode.value = "supplyarea";
			viewmode.dispatchEvent(new Event("change"));
			assert.strictEqual(vscode.getState().viewMode, "supplyarea");

			runMessage(worldmap, { command: "enablesupplyarea", data: false });

			// A render indexes its tables by the view mode, so a select left pointing at a removed
			// option falls back to a usable one and the change reaches the page's own state.
			assert.strictEqual(viewmode.value, "province");
			assert.strictEqual(vscode.getState().viewMode, "province");
		});
	});

	it("leaves the world-map controls alone for other messages", () => {
		installWorldMapShell();
		(window as any).__enableSupplyArea = false;

		withImmediateAnimationFrames(() => {
			withoutWindowListeners(() =>
				withQuietScrolling(() => run(worldmap, "load", new Event("load"))),
			);

			withPosts((posts) => {
				runMessage(worldmap, { command: "provincemapsummary", data: {} });

				assert.deepStrictEqual(posts, []);
				assert.deepStrictEqual(supplyAreaOptionCounts(), {
					required: 0,
					forbidden: 1,
					selectValues: [["province"], ["provinceid"]],
				});
			});
		});
	});
});

describe("webview card entrypoints", () => {
	beforeEach(() => {
		resetWebviewState();
		document.body.replaceChildren();
	});

	for (const name of Object.keys(cardEntrypointState) as CardEntrypoint[]) {
		it(`${name} evaluates with a stored filter selection`, () => {
			vscode.setState(cardEntrypointState[name]);

			assert.doesNotThrow(() => reloadCardEntrypoint(name));
		});
	}
});
