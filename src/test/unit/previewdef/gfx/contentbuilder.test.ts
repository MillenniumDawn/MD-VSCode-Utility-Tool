import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import * as hoiparser from "../../../../hoiformat/hoiparser";
import { getSpriteTypes } from "../../../../hoiformat/spritetype";
import { renderGfxFile } from "../../../../previewdef/gfx/contentbuilder";
import * as decoder from "../../../../util/image/imagedecoder";
import { handOver } from "../../host";
import { assertPageGetsTable } from "../../i18ntable";

describe("previewdef/gfx renderGfxFile", () => {
	const uri = { fsPath: "/ws/interface/large.gfx", toString: () => "file:///ws/interface/large.gfx" } as vscode.Uri;
	const webview = { cspSource: "", asWebviewUri: (u: vscode.Uri) => u } as unknown as vscode.Webview;

	afterEach(async () => {
		mock.restoreAll();
		await decoder._terminateImageWorkerForTest();
		decoder._resetImageWorkerPathForTest();
	});

	it("hands the page the translation table ahead of its scripts", async () => {
		const content = "spriteTypes = { spriteType = { name = GFX_one texturefile = one.dds } }";

		await assertPageGetsTable("gfx.js", webview => renderGfxFile(content, uri, webview));
	});

	it("reads a large file on the worker and lists every sprite", async () => {
		handOver({
			workspace: { getConfiguration: () => ({ imageDecodeWorkers: 1 }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
		});
		decoder._setImageWorkerPathForTest(require.resolve("../../../../util/image/imageWorker"));
		const content = "#" + "x".repeat(300 * 1024) + "\nspriteTypes = {\n\tspriteType = { name = GFX_one texturefile = one.dds }\n\tspriteType = { name = GFX_two texturefile = two.dds }\n}\n";
		const onHost = getSpriteTypes(hoiparser.parseHoi4File(content, "", { closeBlocksAtEof: true }));
		const parse = mock.method(hoiparser, "parseHoi4File");

		const rendered = await renderGfxFile(content, uri, webview);

		assert.strictEqual(parse.mock.callCount(), 0);
		const html = typeof rendered.html === "string" ? rendered.html : rendered.html();
		for (const sprite of onHost) {
			assert.ok(html.includes(`id="${sprite.name}"`), sprite.name);
			assert.ok(html.includes(`start="${sprite.token?.start}"`), `${sprite.name} keeps its position`);
		}
		assert.strictEqual(onHost.length, 2);
	});
});
