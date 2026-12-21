import * as assert from "assert";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { parseHoi4File, resolveScriptVariables } from "../../../../hoiformat/hoiparser";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { renderButton } from "../../../../util/hoi4gui/button";
import { CorneredTileSprite, Sprite } from "../../../../util/image/sprite";
import { StyleTable } from "../../../../util/styletable";

const sprite = (prototype: object): Sprite => Object.create(prototype, {
	id: { value: "s" }, width: { value: 192 }, height: { value: 192 },
	borderSize: { value: { x: 64, y: 64 } }, getTiles: { value: () => [] }, frame: { value: () => undefined },
});

async function css(body: string, image: Sprite): Promise<string> {
	const gui = convertNodeToJson<GuiFile>(resolveScriptVariables(parseHoi4File(
		`guiTypes = { containerWindowType = { name = "w" buttonType = { name = "b" spriteType = "GFX_s" position = { x = 200 y = 100 } ${body} } } }`,
	)), guiFileSchema);
	const styleTable = new StyleTable();
	await renderButton(gui.guitypes[0]!.containerwindowtype[0]!.buttontype[0]!,
		{ size: { width: 400, height: 300 }, orientation: "upper_left" },
		{ styleTable, getSprite: async () => image });
	return styleTable.toRawCss().replace(/\s+/g, " ");
}

describe("util/hoi4gui/button", () => {
	const box = (width: number, height: number, left = 200, top = 100) =>
		`left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px;`;

	// [case, the button's extra script, the sprite's class, the box it must take]
	const cases: [string, string, object, string][] = [
		["draws a tiled sprite at the size the button declares", "size = { x = 190 y = 72 }", CorneredTileSprite.prototype, box(190, 72)],
		["reads width and height too", "size = { width = 50%% height = 72 }", CorneredTileSprite.prototype, box(200, 72)],
		["keeps the texture size on a tiled sprite without one", "", CorneredTileSprite.prototype, box(192, 192)],
		["keeps the texture size on a plain sprite", "size = { x = 190 y = 72 }", Sprite.prototype, box(192, 192)],
		["centres the declared size", "size = { x = 190 y = 72 } centerposition = yes", CorneredTileSprite.prototype, box(190, 72, 105, 64)],
	];

	for (const [name, body, prototype, expected] of cases) {
		it(name, async () => {
			const result = await css(body, sprite(prototype));
			assert.ok(result.includes(expected), result);
		});
	}
});
