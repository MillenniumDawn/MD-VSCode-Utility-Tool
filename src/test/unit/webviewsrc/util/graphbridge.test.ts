import * as assert from "node:assert";
import { bridgeOverRemoved, skippedBySource } from "../../../../../webviewsrc/util/graphbridge";

describe("graph paths across successive filters", () => {
	it("keeps earlier skips in order on every segment, including the final hop", () => {
		const adjacency = new Map([
			["a", [{ to: "b", skipped: ["x", "y"] }]],
			["b", [{ to: "end", skipped: ["p", "q"] }]],
		]);
		const edges = bridgeOverRemoved(
			[{ from: "start", to: "a", skipped: ["first", "second"] }],
			id => adjacency.has(id),
			adjacency,
		);
		const skipped = ["first", "second", "a", "x", "y", "b", "p", "q"];
		assert.deepStrictEqual(edges, [{ from: "start", to: "end", skipped }]);
		assert.deepStrictEqual(skippedBySource([
			...edges, { from: "start", to: "other", skipped: ["q", "extra", "x"] },
		]).get("start"), [...skipped, "extra"]);
	});
});
