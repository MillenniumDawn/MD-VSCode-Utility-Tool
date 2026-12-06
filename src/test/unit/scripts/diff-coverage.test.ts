import * as assert from "assert";

const { evaluate, parseLcov } = require("../../../../../scripts/diff-coverage.ts");

describe("scripts/diff-coverage", () => {
	it("merges duplicate normalized source records regardless of their order", () => {
		const records = [
			["SF:src/foo.ts", "DA:1,0", "DA:2,3", "end_of_record"],
			["SF:/repo/src/foo.ts", "DA:1,1", "DA:3,0", "end_of_record"],
		];
		const parseRecords = (orderedRecords: string[][]) =>
			parseLcov(orderedRecords.flat().join("\n"), "/repo");
		const firstOrder = parseRecords(records);
		const reverseOrder = parseRecords([...records].reverse());

		assert.deepStrictEqual([...firstOrder.keys()], ["src/foo.ts"]);
		assert.deepStrictEqual([...firstOrder], [...reverseOrder]);
		assert.deepStrictEqual([...firstOrder.get("src/foo.ts")], [[1, 1], [2, 3], [3, 0]]);

		const changed = new Map([["src/foo.ts", new Set([1, 2, 3])]]);
		for (const coverage of [firstOrder, reverseOrder]) {
			const result = evaluate(coverage, changed, 80);
			assert.strictEqual(result.measured, 3);
			assert.strictEqual(result.covered, 2);
			assert.deepStrictEqual(result.uncovered, [{ file: "src/foo.ts", line: 3 }]);
		}
	});
});
