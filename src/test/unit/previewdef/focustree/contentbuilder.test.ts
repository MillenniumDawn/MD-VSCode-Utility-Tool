import * as assert from "assert";
import { JSDOM } from "jsdom";
import { type Mock, mock } from "node:test";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File, resolveScriptVariables } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { buildFocusTreeHtml, buildFocusTreeIconStyles, buildFocusTreePayload } from "../../../../previewdef/focustree/contentbuilder";
import { FocusTreeLayout, standardFocusTreeLayout } from "../../../../previewdef/focustree/layout";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as imagecache from "../../../../util/image/imagecache";
import { CorneredTileSprite, Image, Sprite } from "../../../../util/image/sprite";
import * as localisationIndex from "../../../../util/localisationIndex";
import { handOver } from "../../host";
import { shape } from "../../markup";

const file = "common/national_focus/test.txt";

function configure(settings: Record<string, unknown>): void {
	handOver({ workspace: { getConfiguration: () => settings } });
	refreshFeatureFlags();
}

async function build(tree: Record<string, unknown>) {
	const loader = { file, load: async () => ({ result: { focusTrees: [tree], gfxFiles: [], overlayGfxFiles: [] } }) };
	const payload = await buildFocusTreePayload(loader as never, undefined, { resolveIcons: false });
	assert.ok(payload);
	return payload;
}

const focus = (extra: Record<string, unknown> = {}) => ({
	id: "focus_a", x: 0, y: 0, icon: [{ icon: "GFX_focus_a" }], text: undefined, textIcon: undefined, overlay: undefined,
	token: { start: 0, end: 10 }, file, ...extra,
});
const tree = (extra: Record<string, unknown> = {}) => ({
	id: "test_tree", focuses: { focus_a: focus() }, inlayWindows: [], inlayWindowRefs: [], warnings: [], allowBranchOptions: [], ...extra,
});

describe("previewdef/focustree contentbuilder", () => {
	beforeEach(() => {
		configure({});
		// None reads a file or an index here: the titlebar styles are empty and every sprite is 8 by 8.
		mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({}));
		mock.method(imagecache, "getSpriteByGfxName", async () => ({ width: 8, height: 8, frame: () => undefined }));
		mock.method(imagecache, "getSpriteSources", async () => []);
		mock.method(imagecache, "getTextureSource", async () => "");
	});

	afterEach(() => {
		mock.restoreAll();
		configure({});
	});

	it("places search and its count before both condition selectors", async () => {
		configure({ useConditionInFocus: true });
		const payload = await build(tree());
		const webview = { asWebviewUri: (uri: unknown) => uri, cspSource: "" };
		const html = buildFocusTreeHtml(payload, webview as never, { toString: () => file } as never);
		assert.match(html, /id="focus-searchbox".*id="focus-search-count".*id="condition-container".*id="inlay-condition-container"/s);
	});

	describe("inlay slot", () => {
		const gfxFile = "interface/slots.gfx";
		const plainId = "leader_slot";
		// Four characters that end a class attribute or an element, each of them in a name once quoted.
		const hostileId = 'a"b<c></style>';

		async function inlayWindow(slotId: string): Promise<string> {
			const gui = convertNodeToJson<GuiFile>(resolveScriptVariables(parseHoi4File(`guiTypes = {
				containerWindowType = {
					name = "slot_window"
					position = { x = 0 y = 0 }
					size = { width = 100 height = 100 }
					iconType = { name = "slot" spriteType = "GFX_slot" position = { x = 10 y = 10 } }
				}
			}`)), guiFileSchema);
			const guiWindow = gui.guitypes[0]!.containerwindowtype[0]!;
			(guiWindow.icontype[0] as { name: string }).name = slotId;
			const slot = {
				id: slotId, file,
				gfxOptions: [{ gfxName: "GFX_slot", gfxFile, file, condition: { scopeName: "", nodeContent: "" } }],
			};
			const inlay = {
				id: "inlay", file, token: undefined, windowName: "slot_window", guiWindow, internal: true, visible: true,
				position: { x: 0, y: 0 }, scriptedImages: [slot], scriptedButtons: [], conditionExprs: [],
			};
			return (await build(tree({ inlayWindows: [inlay] }))).renderedInlayWindows["inlay"]!;
		}

		it("names the class to swap in after the slot, spelled so no id can close the attribute", async () => {
			assert.ok((await inlayWindow(plainId)).includes("{{inlay_slot_class:leader_slot}}"));
			const hostile = await inlayWindow(hostileId);
			assert.ok(hostile.includes("{{inlay_slot_class:a%22b%3Cc%3E%3C%2Fstyle%3E}}"), hostile);
			assert.ok(!hostile.includes(hostileId), hostile);
		});

		it("keeps distinct slot ids from sharing a placeholder", async () => {
			const first = (await inlayWindow("a-b")).match(/\{\{inlay_slot_class:[^}]*\}\}/)?.[0];
			const second = (await inlayWindow("a_45b")).match(/\{\{inlay_slot_class:[^}]*\}\}/)?.[0];
			assert.ok(first);
			assert.ok(second);
			assert.notStrictEqual(first, second);
		});

		it("gains no element or attribute from a slot named with a quote, a bracket and </style>", async () => {
			assert.deepStrictEqual(shape(await inlayWindow(hostileId)), shape(await inlayWindow(plainId)));
		});
	});

	describe("inlay window", () => {
		let slowSprite: string;

		beforeEach(() => {
			slowSprite = "";
			(imagecache.getSpriteByGfxName as unknown as Mock<typeof imagecache.getSpriteByGfxName>).mock.mockImplementation(async (name: string) => {
				await new Promise(resolve => setTimeout(resolve, name === slowSprite ? 20 : 0));
				return new Sprite(name, { uri: `cache://${name}`, width: 8, height: 8 } as Image, 1);
			});
		});

		function inlay(id: string, position: { x: number; y: number }) {
			const gui = convertNodeToJson<GuiFile>(resolveScriptVariables(parseHoi4File(`guiTypes = {
				containerWindowType = {
					name = "${id}"
					position = { x = 0 y = 0 }
					size = { width = 100 height = 100 }
					iconType = { name = "left" spriteType = "GFX_left" position = { x = 10 y = 10 } }
					iconType = { name = "right" spriteType = "GFX_right" position = { x = 60 y = 10 } }
				}
			}`)), guiFileSchema);
			return {
				id, file, token: undefined, windowName: id, guiWindow: gui.guitypes[0]!.containerwindowtype[0]!, internal: true,
				visible: true, position, scriptedImages: [], scriptedButtons: [], conditionExprs: [],
			};
		}

		it("carries its position in the markup, which an edit sends without new CSS", async () => {
			const before = await build(tree({ inlayWindows: [inlay("a", { x: 10, y: 20 }), inlay("b", { x: 30, y: 40 })] }));
			assert.match(before.renderedInlayWindows["a"]!, /^<div [^>]*style="left: 10px; top: 20px;"/);
			assert.match(before.renderedInlayWindows["b"]!, /^<div [^>]*style="left: 30px; top: 40px;"/);

			const moved = await build(tree({ inlayWindows: [inlay("a", { x: 50, y: 20 }), inlay("b", { x: 30, y: 40 })] }));
			assert.notStrictEqual(moved.renderedInlayWindows["a"], before.renderedInlayWindows["a"]);
			assert.strictEqual(moved.styleTable.toRawCss(), before.styleTable.toRawCss());
		});

		it("draws the same whichever sprite loads first", async () => {
			const render = () => build(tree({ inlayWindows: [inlay("a", { x: 0, y: 0 })] }));

			slowSprite = "GFX_left";
			const first = await render();
			slowSprite = "GFX_right";
			const second = await render();

			assert.ok(first.renderedInlayWindows["a"]!.includes("GFX_right"));
			assert.deepStrictEqual(second.renderedInlayWindows, first.renderedInlayWindows);
			assert.notDeepStrictEqual(Object.keys(second.styleTable.styleRecords), Object.keys(first.styleTable.styleRecords));
			assert.deepStrictEqual(second.styleTable.styleRecords, first.styleTable.styleRecords);
		});
	});

	describe("shortcut buttons", () => {
		// The vanilla focus_tree_shortcut_item, cut to what decides its look.
		const itemGui = `guiTypes = {
			containerWindowType = {
				name = "focus_tree_shortcut_item"
				size = { width = 190 height = 72 }
				buttonType = { name = "shortcut_button" spriteType = "GFX_border" size = { x = 190 y = 72 } }
				instantTextboxType = { name = "name" position = { x = -32 y = -30 } maxWidth = 112 maxHeight = 60 orientation = center }
				buttonType = { name = "focus_button" position = { x = 37 y = 37 } centerposition = yes scale = 0.6 }
			}
		}`;
		const border = Object.create(CorneredTileSprite.prototype, {
			id: { value: "border" }, width: { value: 192 }, height: { value: 192 },
			borderSize: { value: { x: 64, y: 64 } }, getTiles: { value: () => [] }, frame: { value: () => undefined },
		});
		const icon = { uri: "cache://icon", width: 94, height: 86 };
		const shortcuts = [{ name: "FIRST", target: "focus_a" }, { name: "SECOND", target: "focus_a" }];

		function loader(options: { names?: string[]; noGui?: boolean; art?: "decoration" | "background" } = {}) {
			const extraArt = options.art === "decoration"
				? 'iconType = { name = "decoration" spriteType = "GFX_decor" }'
				: options.art === "background"
					? 'background = { name = "backdrop" spriteType = "GFX_decor" }'
					: "";
			const source = itemGui.replace("buttonType", extraArt + "\nbuttonType");
			const gui = convertNodeToJson<GuiFile>(resolveScriptVariables(parseHoi4File(source)), guiFileSchema);
			const shortcutGui = options.noGui ? undefined : { item: gui.guitypes[0]!.containerwindowtype[0]! };
			const drawn = options.names?.map(name => ({ name, target: "focus_a" })) ?? shortcuts;
			return { file, load: async () => ({ result: { focusTrees: [tree({ shortcuts: drawn })], gfxFiles: [], overlayGfxFiles: [], shortcutGui } }) } as never;
		}

		beforeEach(() => {
			mock.method(imagecache, "getSpriteByGfxName", async (name: string) =>
				name === "GFX_border" ? border : { image: icon, width: icon.width, height: icon.height, frame: () => undefined });
		});

		/** The declarations of every rule whose class the markup carries under this style name. */
		function declarations(css: string, markup: string, name: string): string {
			const classes = [...new Set(markup.match(new RegExp(`st-${name}(-[0-9a-f]{16})?(?![\\w-])`, "g")) ?? [])];
			assert.ok(classes.length > 0, `no ${name} class in ${markup}`);
			return classes.map(cls => new RegExp(`\\.${cls} \\{([^}]*)\\}`).exec(css)?.[1] ?? "").join(" ");
		}

		it("draws each as its own 72px row with the button at the size the gui declares", async () => {
			const payload = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			assert.ok(payload);
			const items = payload.renderedShortcuts[0]!;
			const css = payload.styleTable.toRawCss();

			assert.strictEqual(items.length, 2);
			for (const item of items) {
				for (const name of ["shortcut-item", "button", "corneredtilesprite"]) {
					const rule = declarations(css, item, name);
					assert.ok(rule.includes("width: 190px") && rule.includes("height: 72px"), `${name}: ${rule}`);
				}
			}
		});

		it("lets a raw localisation key wrap inside the name box", async () => {
			const payload = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.ok(declarations(payload.styleTable.toRawCss(), payload.renderedShortcuts[0]![0]!, "shortcut-name-common")
				.includes("overflow-wrap: anywhere"));
		});

		it("leaves the spaces of a name to wrap between words, still escaped", async () => {
			const payload = await buildFocusTreePayload(loader({ names: ["Security and <Expansion>"] }), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.ok(payload.renderedShortcuts[0]![0]!.includes(">Security and &lt;Expansion&gt;</div>"), payload.renderedShortcuts[0]![0]);
		});

		/** The text colour and shadow set on a button and on its label, which inherits the button's. */
		function textPaint(css: string, markup: string): string[] {
			return [/class="([^"]*)"/, /class="([^"]*st-shortcut-name-common[^"]*)"/]
				.flatMap(element => element.exec(markup)![1]!.trim().split(/\s+/))
				.flatMap(cls => [...css.matchAll(new RegExp(`\\.${cls} \\{([^}]*)\\}`, "g"))])
				.flatMap(([, body]) => body!.match(/(?<![-\w])(color|text-shadow):[^;]*/g) ?? []);
		}

		it("paints the label white over the button art, on both passes", async () => {
			const structure = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			const icons = await buildFocusTreeIconStyles(loader());
			assert.ok(structure && icons);
			// An updated page gets the structure rules with the icon rules after them.
			const css = structure.styleTable.toRawCss() + icons.styleTable.toRawCss();

			assert.deepStrictEqual(textPaint(css, structure.renderedShortcuts[0]![0]!),
				["color: white", "text-shadow: 0 0 3px black, 0px 0px 5px black"]);
		});

		it("leaves the label in the theme's text colour when the button art cannot be found", async () => {
			(imagecache.getSpriteByGfxName as unknown as Mock<typeof imagecache.getSpriteByGfxName>).mock.mockImplementation(async () => undefined);
			const payload = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.deepStrictEqual(textPaint(payload.styleTable.toRawCss(), payload.renderedShortcuts[0]![0]!), []);
		});

		for (const art of ["decoration", "background"] as const) {
			it(`uses the theme for decoration alone and white for a backdrop (${art})`, async () => {
				(imagecache.getSpriteByGfxName as unknown as Mock<typeof imagecache.getSpriteByGfxName>).mock.mockImplementation(
					async (name: string) => name === "GFX_decor" ? new Sprite(name, icon as Image, 1) : undefined,
				);
				const payload = await buildFocusTreePayload(loader({ art }), undefined, { resolveIcons: false });
				assert.ok(payload);
				const markup = payload.renderedShortcuts[0]![0]!;
				assert.match(markup, /sprite-img-GFX_decor/i);
				assert.deepStrictEqual(textPaint(payload.styleTable.toRawCss(), markup),
					art === "background" ? ["color: white", "text-shadow: 0 0 3px black, 0px 0px 5px black"] : []);
			});
		}

		it("leaves the label in the theme's text colour on the plain box drawn with no gui", async () => {
			const payload = await buildFocusTreePayload(loader({ noGui: true }), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.deepStrictEqual(textPaint(payload.styleTable.toRawCss(), payload.renderedShortcuts[0]![0]!), []);
		});

		it("clears the placeholder colour when the icon pass lays the picture over it", async () => {
			const structure = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			const icons = await buildFocusTreeIconStyles(loader());
			assert.ok(structure && icons);
			const name = /st-shortcut-icon-[\w-]+/.exec(structure.renderedShortcuts[0]![0]!)![0];
			const rule = (css: string) => new RegExp(`\\.${name} \\{([^}]*)\\}`).exec(css)![1]!;

			assert.ok(rule(structure.styleTable.toRawCss()).includes("background: rgba"));
			// The pushed rule only adds to the placeholder's, so it has to override the colour itself.
			assert.ok(rule(icons.styleTable.toRawCss()).includes("background-color: transparent"));
		});

		// The game's shortcut_grid has format = "LOWER_LEFT": it fills upwards from the first shortcut.
		it("stacks them upwards in file order, with the fold arrow under the list", async () => {
			configure({ useConditionInFocus: false });
			const payload = await buildFocusTreePayload(loader(), undefined, { resolveIcons: false });
			assert.ok(payload);
			const webview ={ asWebviewUri: (uri: unknown) => uri, cspSource: "" };
			const page = buildFocusTreeHtml(payload, webview as never, { toString: () => file } as never);
			const rule = (selector: string) => new RegExp(`${selector} \\{([^}]*)\\}`).exec(page)![1]!;

			assert.deepStrictEqual(payload.renderedShortcuts[0]!.map(item => /data-shortcut-index="(\d)"/.exec(item)![1]), ["0", "1"]);
			assert.match(rule("#shortcut-list"), /flex-direction: column-reverse;/);
			assert.match(rule("#shortcut-overlay"), /flex-direction: column;/);
			assert.ok(page.indexOf('id="shortcut-list"') < page.indexOf('id="shortcut-toggle"'));
		});
	});

	describe("name bars", () => {
		beforeEach(() => {
			mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({ gold: "GFX_gold" }));
			mock.method(imagecache, "getSpriteByGfxName", async (name: string) =>
				({ image: { uri: `cache://${name}`, width: 164, height: 40 }, width: 164, height: 40, frame: () => undefined }));
		});

		function loader(defaultTitlebarSprite: string | undefined, focuses: Record<string, unknown>) {
			return {
				file,
				load: async () => ({ result: { focusTrees: [tree({ focuses })], gfxFiles: [], overlayGfxFiles: [], defaultTitlebarSprite } }),
			} as never;
		}

		const plain = { focus_a: focus(), focus_b: focus({ id: "focus_b" }), focus_c: focus({ id: "focus_c", textIcon: "unknown" }) };

		/** The CSS of the titlebar class the focus carries, and whether it says it has a bar. */
		function bar(css: string, markup: string): { rule: string; has: boolean } {
			const cls = /focus-titlebar-layer (st-focus-titlebar-[\w-]+)/.exec(markup)![1]!;
			return { rule: new RegExp(`\\.${cls} \\{([^}]*)\\}`).exec(css)![1]!, has: markup.includes('data-has-titlebar="true"') };
		}

		it("draws the default bar, once, behind every focus without a bar of its own", async () => {
			const payload = await buildFocusTreePayload(loader("GFX_default", plain), undefined, { resolveIcons: false });
			assert.ok(payload);
			const css = payload.styleTable.toRawCss();

			for (const id of Object.keys(plain)) {
				const { rule, has } = bar(css, payload.renderedFocus[id]!);
				assert.ok(has && rule.includes("url(cache://GFX_default)"), rule);
			}
			assert.strictEqual(css.split("cache://GFX_default").length, 2);
			assert.strictEqual(payload.toolbarFlags.hasTitlebar, true);
		});

		it("keeps a focus's own style over the default", async () => {
			const payload = await buildFocusTreePayload(loader("GFX_default", { focus_a: focus({ textIcon: "gold" }) }), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.ok(bar(payload.styleTable.toRawCss(), payload.renderedFocus["focus_a"]!).rule.includes("url(cache://GFX_gold)"));
		});

		it("draws none when no default resolves", async () => {
			const payload = await buildFocusTreePayload(loader(undefined, plain), undefined, { resolveIcons: false });
			assert.ok(payload);
			const { rule, has } = bar(payload.styleTable.toRawCss(), payload.renderedFocus["focus_a"]!);

			assert.ok(!has && rule.includes("display: none"), rule);
			assert.strictEqual(payload.toolbarFlags.hasTitlebar, false);
		});

		it("sends the default bar with the icon pass, over a page that had none", async () => {
			const icons = await buildFocusTreeIconStyles(loader("GFX_default", plain));
			assert.ok(icons);
			const rule = /\.st-focus-titlebar-[\w-]+ \{([^}]*)\}/.exec(icons.styleTable.toRawCss())![1]!;

			assert.ok(rule.includes("url(cache://GFX_default)") && rule.includes("display: block"), rule);
		});

		const layouts: [string, FocusTreeLayout, number][] = [
			["standard", standardFocusTreeLayout, 147],
			["gui", { ...standardFocusTreeLayout, mode: "gui", item: { ...standardFocusTreeLayout.item, nameWidth: 120 } }, 120],
		];

		for (const [mode, layout, width] of layouts) {
			it(`boxes the name to the bar in the ${mode} layout only while the bar is shown`, async () => {
				const stub = {
					file,
					load: async () => ({ result: { focusTrees: [tree({ focuses: plain })], gfxFiles: [], overlayGfxFiles: [], defaultTitlebarSprite: "GFX_default", layout } }),
				} as never;
				const payload = await buildFocusTreePayload(stub, undefined, { resolveIcons: false });
				assert.ok(payload);
				const rules = [...payload.styleTable.toRawCss().matchAll(/([^{}]+)\{([^}]*)\}/g)]
					.map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }));
				const boxing = rules.filter(rule => /st-focus-span|focus-label|focus-id/.test(rule.selector));
				const shown = boxing.filter(rule => rule.selector.includes(":not(.no-name-bars *)"));

				assert.ok(shown.some(rule => rule.body.includes(`width: ${width}px;`)), JSON.stringify(shown));
				assert.ok(shown.every(rule => rule.selector.includes('[data-has-titlebar="true"]')), JSON.stringify(shown));
				// Whatever else styles the text is what a tree without bars had before.
				const always = boxing.filter(rule => !shown.includes(rule));
				assert.deepStrictEqual(always.map(rule => rule.selector), [".st-focus-span"]);
				assert.ok(!/(^|\s)(width|overflow|position: absolute)/.test(always[0]!.body), always[0]!.body);
			});
		}

		it("keeps the bar's own width for a name whose neighbor is closer than that", async () => {
			const payload = await buildFocusTreePayload(loader("GFX_default", plain), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.ok(payload.renderedFocus["focus_a"]!.includes('<span class="grid-name st-focus-span">'));
			assert.match(payload.styleTable.toRawCss(), /:not\(\.no-name-bars \*\)\) \{[^}]*max-width: none;/);
		});

		it("names the focus in the tooltip, since the bar may cut the text short", async () => {
			configure({ localisationIndex: true });
			mock.method(localisationIndex, "getLocalisedTextQuick", async () => "A long name");
			const payload = await buildFocusTreePayload(loader("GFX_default", { focus_a: focus() }), undefined, { resolveIcons: false });
			assert.ok(payload);

			assert.match(payload.renderedFocus["focus_a"]!, /title="focus_a\s+A long name\s/);
		});

		// The link sits 33px under the slot's middle and the icons 18px over it.
		it("moves the exclusive link up to the icons while the bars are off, on both passes", async () => {
			const payload = await buildFocusTreePayload(loader("GFX_default", plain), undefined, { resolveIcons: false });
			const icons = await buildFocusTreeIconStyles(loader("GFX_default", plain));
			assert.ok(payload && icons);

			for (const table of [payload.styleTable, icons.styleTable]) {
				assert.match(table.toRawCss(), /\.st-focus-exclusive-link:where\(\.no-name-bars \*\) \{\s*transform: translateY\(-51px\);/);
			}
		});
	});

	describe("toolbar condition dropdowns", () => {
		async function toolbar(useConditionInFocus: boolean) {
			configure({ useConditionInFocus });
			const payload = await build(tree());
			const webview = { asWebviewUri: (uri: unknown) => uri, cspSource: "" };
			const { document } = new JSDOM(buildFocusTreeHtml(payload, webview as never, { toString: () => file } as never)).window;
			const css = payload.styleTable.toRawCss();
			const rules = (element: Element) =>
				[...element.classList].map(name => new RegExp(`\\.${name} \\{([^}]*)\\}`).exec(css)?.[1] ?? "").join(" ");
			return { document, rules };
		}

		it("lets the search input give up width while keeping a usable text field", async () => {
			const { document, rules } = await toolbar(true);
			const search = document.getElementById("focus-searchbox")!;
			assert.match(rules(search), /flex-shrink:\s*1/);
			assert.match(rules(search), /min-width:\s*6em/);
		});

		const boxes: [boolean, string, string, boolean][] = [
			[true, "condition-container", "conditions", true],
			[true, "inlay-condition-container", "inlay-conditions", true],
			[false, "allowbranch-container", "allowbranch", false],
		];
		for (const [useConditionInFocus, containerId, id, capped] of boxes) {
			it(`lets #${id} give up width, down to a floor, when the strip is short`, async () => {
				const { document, rules } = await toolbar(useConditionInFocus);
				const container = document.getElementById(containerId)!;
				const select = document.getElementById(id)!;

				assert.match(rules(container), /flex-shrink:\s*1/);
				assert.match(rules(container.firstElementChild!), /display:\s*grid;.*minmax\(130px, max-content\)/);
				assert.match(rules(select), /width:\s*100%;\s*overflow:\s*hidden/);
				assert.strictEqual(/max-width:\s*400px/.test(rules(select)), capped);
			});
		}
	});

	describe("localised label", () => {
		const hostile = '"quoted" <img src=x onerror=1> </style>';
		// [where the label comes from, the localisation of the focus itself, the focus's text key]
		const sources: [string, Record<string, string>, string | undefined][] = [
			["the focus id", {}, undefined],
			["the focus text", { focus_a: "focus_a" }, "FOCUS_A_TEXT"],
		];

		let labels: Record<string, string> = {};

		beforeEach(() => {
			configure({ localisationIndex: true });
			mock.method(localisationIndex, "getLocalisedTextQuick", async (key: string) => labels[key] ?? key);
		});

		for (const [name, own, text] of sources) {
			async function label(localised: string): Promise<string> {
				labels = { ...own, [text ?? "focus_a"]: localised };
				return (await build(tree({ focuses: { focus_a: focus({ text }) } }))).renderedFocus["focus_a"]!;
			}

			it(`escapes the label taken from ${name} and leaves its spaces to wrap`, async () => {
				assert.ok((await label("Two words")).includes('<br/><span class="focus-name">Two words</span>'));
				assert.ok((await label(hostile)).includes('<br/><span class="focus-name">&quot;quoted&quot; &lt;img src=x onerror=1&gt; &lt;/style&gt;</span>'));
			});

			it(`gains no element or attribute from a label taken from ${name}`, async () => {
				assert.deepStrictEqual(shape(await label(hostile)), shape(await label("Plain")));
			});
		}
	});
});
