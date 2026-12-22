import * as assert from "assert";
import { mock } from "node:test";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { loadDefaultTitlebarSprite } from "../../../../previewdef/focustree/titlebar";
import * as fileloader from "../../../../util/fileloader";

describe("previewdef/focustree/titlebar loadDefaultTitlebarSprite", () => {
	afterEach(() => mock.restoreAll());

	const gold = "style = { name = gold available = GFX_gold }";
	// [case, the styles file, the sprite read from it]
	const cases: [string, string, string | null][] = [
		["takes the unavailable sprite of the style flagged as default", `${gold} style = { name = plain default = yes available = GFX_plain unavailable = GFX_dark }`, "GFX_dark"],
		["has none when no style is the default", gold, null],
		["has none when the default is turned off", "style = { name = plain default = no unavailable = GFX_dark }", null],
	];

	for (const [name, content, expected] of cases) {
		it(name, async () => {
			mock.method(fileloader, "parseHoi4FileCached", async () => parseHoi4File(content));
			assert.strictEqual(await loadDefaultTitlebarSprite(), expected);
		});
	}

	it("tells a file that cannot be read from one without a default", async () => {
		mock.method(fileloader, "parseHoi4FileCached", async () => {
			throw new Error("not found");
		});
		assert.strictEqual(await loadDefaultTitlebarSprite(), undefined);
	});
});
