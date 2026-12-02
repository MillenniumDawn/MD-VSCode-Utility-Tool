import * as assert from "assert";
import type * as vscode from "vscode";
import { JSDOM } from "jsdom";
import { guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { LoaderSession } from "../../../../util/loader/loader";
import { GuiFileLoader } from "../../../../previewdef/gui/loader";
import { renderGuiFile } from "../../../../previewdef/gui/contentbuilder";
import { handOver } from "../../host";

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
		const page = JSDOM.fragment(await renderGuiFile(loader, uri, webview));
		const start = source("here").indexOf("windowType");
		for (const [name, owner] of [["here", null], ["away", dependency]] as const) {
			const child = page.querySelector(`#containerwindow_${name} .childcontainerwindow_child.navigator`);
			assert.ok(child, name);
			assert.strictEqual(child.getAttribute("start"), String(start));
			assert.strictEqual(child.getAttribute("end"), String(start + "windowType".length));
			assert.strictEqual(child.getAttribute("file"), owner);
		}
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
});
