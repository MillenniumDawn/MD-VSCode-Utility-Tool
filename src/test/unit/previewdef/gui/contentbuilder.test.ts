import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { JSDOM } from "jsdom";
import { guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { LoaderSession } from "../../../../util/loader/loader";
import { GuiFileLoader } from "../../../../previewdef/gui/loader";
import { renderGuiFile } from "../../../../previewdef/gui/contentbuilder";
import { decideLoaderRender, normalizeRender, renderedHtml } from "../../../../previewdef/updateablepreview";
import * as imagecache from "../../../../util/image/imagecache";
import { Image, Sprite } from "../../../../util/image/sprite";
import { handOver } from "../../host";
import { assertPageGetsTable } from "../../i18ntable";

const webview = { asWebviewUri: (u: unknown) => u, cspSource: "" } as unknown as vscode.Webview;
const uri = { toString: () => "file:///preview.gui" } as vscode.Uri;

describe("previewdef/gui/contentbuilder", () => {
	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
	});

	afterEach(() => {
		refreshFeatureFlags();
	});

	it("keeps a nested navigator's offsets in its defining GUI file", async () => {
		const file = "interface/main.gui";
		const dependency = "interface/other file.gui";
		const source = (name: string) => `guiTypes = { containerWindowType = { name = ${name} windowType = { name = child } } }`;
		const guiFiles = ([[dependency, "away"], [file, "here"]] as const).map(([path, name]) => ({
			file: path,
			data: convertNodeToJson(parseHoi4File(source(name), path), guiFileSchema),
		}));
		const loader = { file, load: async () => ({ result: { guiFiles, gfxFiles: [] } }) } as unknown as GuiFileLoader;
		const page = JSDOM.fragment(renderedHtml(normalizeRender(await renderGuiFile(loader, uri, webview))));
		const start = source("here").indexOf("windowType");
		for (const [name, owner] of [["here", null], ["away", dependency]] as const) {
			const child = page.querySelector(`#containerwindow_${name} .childcontainerwindow_child.navigator`);
			assert.ok(child, name);
			assert.strictEqual(child.getAttribute("start"), String(start));
			assert.strictEqual(child.getAttribute("end"), String(start + "windowType".length));
			assert.strictEqual(child.getAttribute("file"), owner);
		}
	});

	it("lists the file's own windows before those of a file it names", async () => {
		const file = "interface/main.gui";
		const guiFiles = [["interface/first.gui", "a"], ["interface/second.gui", "b"], [file, "own"]].map(([path, name]) => ({
			file: path,
			data: convertNodeToJson(parseHoi4File(`guiTypes = { containerWindowType = { name = ${name} } }`, path), guiFileSchema),
		}));
		const loader = { file, load: async () => ({ result: { guiFiles, gfxFiles: [] } }) } as unknown as GuiFileLoader;

		const page = JSDOM.fragment(renderedHtml(normalizeRender(await renderGuiFile(loader, uri, webview))));

		assert.deepStrictEqual([...page.querySelectorAll("#folderSelector option")].map((option) => option.textContent), ["own", "a", "b"]);
		assert.deepStrictEqual(guiFiles.map((guiFile) => guiFile.file).at(-1), file);
	});

	it("hands the page the translation table ahead of its scripts", async () => {
		const data = convertNodeToJson(parseHoi4File("guiTypes = { containerWindowType = { name = main } }", "main.gui"), guiFileSchema);
		const loader = {
			file: "main.gui",
			load: async () => ({ result: { guiFiles: [{ file: "main.gui", data }], gfxFiles: [] } }),
		} as unknown as GuiFileLoader;

		await assertPageGetsTable("guipreview.js", webview => renderGuiFile(loader, uri, webview));
	});

	// A .gfx or .gui edit does not change this file, so the session has to be forced or the loader
	// hands back what it read before.
	it("forces the session on a dependency change", async () => {
		const sessions: LoaderSession[] = [];
		const loader = {
			load: async (session: LoaderSession) => {
				sessions.push(session);
				return { result: { guiFiles: [], gfxFiles: [] }, dependencies: [] };
			},
		} as unknown as GuiFileLoader;

		await renderGuiFile(loader, uri, webview);
		await renderGuiFile(loader, uri, webview, { partial: false, dependencyChanged: true });
		await renderGuiFile(loader, uri, webview, { partial: false, dependencyChanged: false });

		assert.deepStrictEqual(sessions.map((session) => session.force), [false, true, false]);
	});

	describe("a render after an edit", () => {
		let slowIcon: string;
		let picture: string;

		beforeEach(() => {
			picture = "one";
			mock.method(imagecache, "getSpriteByGfxName", async (name: string) => {
				await new Promise(resolve => setTimeout(resolve, name === slowIcon ? 20 : 0));
				return new Sprite(name, { uri: `data:${name}/${picture}`, width: 10, height: 10 } as Image, 1);
			});
		});

		afterEach(() => {
			mock.restoreAll();
		});

		async function render() {
			const source = `guiTypes = { containerWindowType = { name = main
				iconType = { name = a spriteType = GFX_a }
				iconType = { name = b spriteType = GFX_b }
			} }`;
			const data = convertNodeToJson(parseHoi4File(source, "interface/main.gui"), guiFileSchema);
			const loader = {
				file: "interface/main.gui",
				load: async () => ({ result: { guiFiles: [{ file: "interface/main.gui", data }], gfxFiles: [] } }),
			} as unknown as GuiFileLoader;
			return normalizeRender(await renderGuiFile(loader, uri, webview));
		}

		const nothing = { hash: undefined, shellFingerprint: undefined, sideFingerprint: undefined, pageUpdateCapable: false };

		it("keeps the page when it draws the same, whichever sprite loads first", async () => {
			slowIcon = "GFX_a";
			const before = decideLoaderRender(await render(), nothing, true);
			slowIcon = "GFX_b";
			const after = decideLoaderRender(await render(), { ...nothing, hash: before.hash }, true);
			assert.strictEqual(after.kind, "skip");
		});

		it("replaces the page when a sprite has a new picture", async () => {
			slowIcon = "";
			const before = decideLoaderRender(await render(), nothing, true);
			picture = "two";
			const after = decideLoaderRender(await render(), { ...nothing, hash: before.hash }, true);
			assert.strictEqual(after.kind, "assign");
		});
	});
});
