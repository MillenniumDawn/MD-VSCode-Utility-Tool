import * as assert from "assert";
import { inPackedZones } from "../../../../../webviewsrc/worldmap/graphutils";

describe("worldmap graphutils inPackedZones", function () {
	// Two zones, [0, 2) x [0, 4) and [4, 8) x [0, 2), with a gap between them.
	const zones = [0, 0, 2, 4, 4, 0, 4, 2];
	const cases: [number, number, boolean][] = [
		[0, 0, true],
		[1, 3, true],
		[2, 0, false],
		[0, 4, false],
		[4, 0, true],
		[7, 1, true],
		[8, 0, false],
		[4, 2, false],
	];

	for (const [x, y, inside] of cases) {
		it(`${inside ? "includes" : "excludes"} (${x}, ${y})`, function () {
			assert.strictEqual(inPackedZones({ x, y }, zones), inside);
		});
	}

	it("finds nothing without zones", function () {
		assert.strictEqual(inPackedZones({ x: 0, y: 0 }, []), false);
	});
});
