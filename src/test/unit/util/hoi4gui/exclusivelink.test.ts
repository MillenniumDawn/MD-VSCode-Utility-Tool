import * as assert from "assert";
import { GridBoxItem } from "../../../../util/hoi4gui/gridboxcommon";
import { applyExclusiveLinkStyle } from "../../../../util/hoi4gui/exclusivelink";

function item(id: string, gridX: number, exclusive: string[], gridY = 0): GridBoxItem {
	return {
		id, gridX, gridY,
		connections: exclusive.map((target) => ({ target, targetType: "related", style: "1px solid red" })),
	};
}

// The pairs left with a link, each named once whichever end holds the connection.
function links(items: GridBoxItem[], canHideApart?: Parameters<typeof applyExclusiveLinkStyle>[2]): string[] {
	applyExclusiveLinkStyle(items, "up", canHideApart);
	return items.flatMap(({ id, connections }) => connections.map(({ target }) => [id, target].sort().join("-"))).sort();
}

describe("util/hoi4gui/exclusivelink", () => {
	it("links only neighbors among nodes of one row that all exclude each other", () => {
		assert.deepStrictEqual(links([
			item("a", 0, ["b", "c", "d"]),
			item("b", 2, ["a", "c", "d"]),
			item("c", 7, ["a", "b", "d"]),
			item("d", 9, ["a", "b", "c"]),
		]), ["a-b", "b-c", "c-d"]);
	});

	it("does so in any order, and when only one node of a pair names the other", () => {
		assert.deepStrictEqual(links([item("c", 4, []), item("a", 0, ["b", "c"]), item("b", 2, ["c"])]), ["a-b", "b-c"]);
		assert.deepStrictEqual(links([item("c", 4, ["b", "a"]), item("b", 2, ["a"]), item("a", 0, [])]), ["a-b", "b-c"]);
	});

	it("leaves out the outer link when an unrelated node sits in the row as well", () => {
		assert.deepStrictEqual(links([
			item("a", 0, ["b", "c"]), item("other", 1, []), item("b", 2, ["a", "c"]), item("c", 4, ["a", "b"]),
		]), ["a-b", "b-c"]);
	});

	it("keeps a link over a node that does not exclude both of its ends", () => {
		assert.deepStrictEqual(links([item("a", 0, ["c"]), item("other", 2, []), item("c", 4, ["a"])]), ["a-c"]);
		assert.deepStrictEqual(links([item("a", 0, ["b", "c"]), item("b", 2, ["a"]), item("c", 4, ["a"])]), ["a-b", "a-c"]);
	});

	it("keeps a link when the third node is beside the pair or on another row", () => {
		assert.deepStrictEqual(links([item("a", 0, ["b", "c"]), item("b", 0, ["c"]), item("c", 4, [])]), ["a-b", "a-c", "b-c"]);
		assert.deepStrictEqual(links([item("a", 0, ["b", "c"]), item("b", 2, ["c"], 1), item("c", 4, [])]), ["a-b", "a-c", "b-c"]);
	});

	it("keeps the outer link over a node that can be hidden without it", () => {
		const row = () => [item("a", 0, ["b", "c"]), item("b", 2, ["a", "c"]), item("c", 4, ["a", "b"])];
		assert.deepStrictEqual(links(row(), (middle) => middle.id === "b"), ["a-b", "a-c", "b-c"]);
		assert.deepStrictEqual(links(row(), (middle) => middle.id !== "b"), ["a-b", "b-c"]);
	});
});
