import * as assert from "assert";
import { HOIPartial, toNumberLike } from "../../../../hoiformat/schema";
import { GridBoxType } from "../../../../hoiformat/gui";
import { renderGridBoxCommon } from "../../../../util/hoi4gui/gridboxcommon";
import { StyleTable } from "../../../../util/styletable";

describe("util/hoi4gui/gridboxcommon", () => {
	it("hands a name width to the slot of the item that has one, and to no other", async () => {
		const slot = { width: toNumberLike(96), height: toNumberLike(130) };
		const markup = await renderGridBoxCommon(
			{ position: { x: toNumberLike(0), y: toNumberLike(0) }, size: slot, slotsize: slot } as HOIPartial<GridBoxType>,
			{ size: { width: 0, height: 0 }, orientation: "upper_left" },
			{
				styleTable: new StyleTable(),
				items: {
					measured: { id: "measured", gridX: 0, gridY: 0, connections: [], nameWidth: 90 },
					plain: { id: "plain", gridX: 1, gridY: 0, connections: [] },
				},
			},
		);

		const styleOf = (id: string) => new RegExp(`data-gridbox-item="${id}"[^>]*?style="([^"]*)"`).exec(markup)![1]!;
		assert.ok(styleOf("measured").includes("--grid-name-width: 90px;"), styleOf("measured"));
		assert.ok(!styleOf("plain").includes("--grid-name-width"), styleOf("plain"));
	});
});
