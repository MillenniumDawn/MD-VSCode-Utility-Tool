import * as assert from "assert";
import { mock } from "node:test";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File, resolveScriptVariables } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { buildFocusTreeHtml, buildFocusTreeIconStyles, buildFocusTreePayload } from "../../../../previewdef/focustree/contentbuilder";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as imagecache from "../../../../util/image/imagecache";
import { CorneredTileSprite } from "../../../../util/image/sprite";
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
		// Neither reads a file or an index here: the titlebar styles are empty and every sprite is 8 by 8.
		mock.method(titlebar, "loadFocusTitlebarStyles", async () => ({}));
		mock.method(imagecache, "getSpriteByGfxName", async () => ({ width: 8, height: 8, frame: () => undefined }));
	});

	afterEach(() => {
		mock.restoreAll();
		configure({});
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

		function loader() {
			const gui = convertNodeToJson<GuiFile>(resolveScriptVariables(parseHoi4File(itemGui)), guiFileSchema);
			const shortcutGui = { item: gui.guitypes[0]!.containerwindowtype[0]! };
			return { file, load: async () => ({ result: { focusTrees: [tree({ shortcuts })], gfxFiles: [], overlayGfxFiles: [], shortcutGui } }) } as never;
		}

		beforeEach(() => {
			mock.method(imagecache, "getSpriteByGfxName", async (name: string) =>
				name === "GFX_border" ? border : { image: icon, width: icon.width, height: icon.height, frame: () => undefined });
		});

		/** The declarations of every rule whose class the markup carries under this style name. */
		function declarations(css: string, markup: string, name: string): string {
			const classes = [...new Set(markup.match(new RegExp(`st-${name}(-\\d+)?(?![\\w-])`, "g")) ?? [])];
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
