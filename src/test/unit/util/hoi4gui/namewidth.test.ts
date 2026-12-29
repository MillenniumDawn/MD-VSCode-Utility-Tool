import * as assert from "assert";
import { GridBoxItem } from "../../../../util/hoi4gui/gridboxcommon";
import { applyNameWidths } from "../../../../util/hoi4gui/namewidth";

// Columns are 96px apart, as in the focus tree: one column of room is 90px, two 186px, three 282px.
function item(id: string, gridX: number, gridY = 0): GridBoxItem {
	return { id, gridX, gridY, connections: [] };
}

function widths(items: GridBoxItem[], format: Parameters<typeof applyNameWidths>[1] = "up"): (number | undefined)[] {
	applyNameWidths(items, format, 96);
	return items.map(({ nameWidth }) => nameWidth);
}

describe("util/hoi4gui/namewidth", () => {
	it("gives each name the distance to the nearer of its neighbors, one or two columns apart", () => {
		assert.deepStrictEqual(widths([item("a", 0), item("b", 2), item("c", 3), item("d", 5)]), [186, 90, 90, 186]);
	});

	it("reads the neighbors by column, whatever order the items come in", () => {
		assert.deepStrictEqual(widths([item("c", 3), item("a", 0), item("b", 2)]), [90, 186, 90]);
	});

	it("stops at three columns for a name alone on its row, or far from the next one", () => {
		assert.deepStrictEqual(widths([item("lone", 4)]), [282]);
		assert.deepStrictEqual(widths([item("a", 0), item("b", 40)]), [282, 282]);
	});

	it("counts only the items of the same row", () => {
		assert.deepStrictEqual(widths([item("a", 0, 0), item("b", 1, 1), item("c", 2, 0)]), [186, 282, 186]);
	});

	it("looks past an item in the same cell to the next column", () => {
		assert.deepStrictEqual(widths([item("a", 0), item("also a", 0), item("b", 2)]), [186, 186, 186]);
		assert.deepStrictEqual(widths([item("a", 0), item("also a", 0)]), [282, 282]);
	});

	it("takes a row from gridX in a tree that grows sideways", () => {
		for (const format of ["left", "right"] as const) {
			// The first two share a column on screen and the last two a row.
			assert.deepStrictEqual(widths([item("above", 0, 0), item("a", 1, 0), item("b", 1, 1)], format), [282, 90, 90]);
		}
	});

	it("works the widths out again after an item has moved", () => {
		const items = [item("a", 0), item("b", 2), item("c", 4)];
		assert.deepStrictEqual(widths(items), [186, 186, 186]);
		items[2]!.gridX = 3;
		assert.deepStrictEqual(widths(items), [186, 90, 90]);
	});
});
