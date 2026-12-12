import * as assert from "node:assert";
import { layoutGraph } from "../../../../../webviewsrc/util/graphlayout";

const card = (id: string) => ({ id, width: 100, height: 50 });

describe("graph layout order", () => {
	it("packs declared roots first, then unlisted roots in payload order", () => {
		const { positions } = layoutGraph(
			["first", "second", "third", "child", "last"].map(card),
			[{ from: "second", to: "child" }],
			["missing", "child", "last", "second"],
		);
		assert.ok(positions.last.y < positions.second.y);
		assert.ok(positions.second.y < positions.first.y);
		assert.ok(positions.first.y < positions.third.y);
		assert.strictEqual(positions.child.y, positions.second.y);
	});

	it("releases disconnected cycles in payload order after draining the queue", () => {
		const { rank } = layoutGraph(
			["root", "z", "b", "a", "y", "leaf"].map(card),
			[
				{ from: "root", to: "leaf" },
				{ from: "a", to: "b" }, { from: "b", to: "a" },
				{ from: "y", to: "z" }, { from: "z", to: "y" },
			],
			["root"],
		);
		assert.deepStrictEqual(rank, { root: 0, leaf: 1, z: 2, y: 1, b: 2, a: 1 });
	});
});
