import * as assert from "assert";
import { mock } from "node:test";
import { renderGfxFile } from "../../../../previewdef/gfx/contentbuilder";
import { loadPictures } from "../../../../previewdef/gfx/pictures";
import { renderedHtml } from "../../../../previewdef/updateablepreview";
import * as fileloader from "../../../../util/fileloader";
import * as imagecache from "../../../../util/image/imagecache";
import { Image } from "../../../../util/image/sprite";
import { handOver } from "../../host";

const file = (fsPath: string) => ({ scheme: "file", fsPath, toString: () => `file://${encodeURI(fsPath)}` }) as any;

describe("previewdef/gfx file names", () => {
	beforeEach(() => handOver({ workspace: { getConfiguration: (() => ({})) as any } }));

	afterEach(() => mock.restoreAll());

	it("names a picture by its path, not as an address", async () => {
		const found = file("/my mod/gfx/a.dds");
		mock.method(fileloader, "getFilePathFromModOrHOI4", async () => found);
		mock.method(fileloader, "expiryToken", async () => "1");
		mock.method(imagecache, "getImageByPath", async () => new Image(Buffer.from([1]), 4, 4, found));

		const [answer] = await loadPictures([{ texture: "gfx/a.dds" }]);

		assert.strictEqual(answer!.picture?.path, "/my mod/gfx/a.dds");
	});

	it("names a file it cannot read by its path, not as an address", async () => {
		const webview = { asWebviewUri: (uri: unknown) => uri, cspSource: "" } as any;

		const page = await renderGfxFile("spriteTypes = { = }", file("/my mod/interface/a.gfx"), webview);

		assert.match(renderedHtml(page).replaceAll("&nbsp;", " "), /In file \/my mod\/interface\/a\.gfx:/);
	});
});
