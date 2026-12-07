import * as assert from "assert";

const { changelogSince, decideAction } = require("../../../../../scripts/close-fixed-issues.ts");

function section(version: string, length: number) {
	const heading = `v${version}`;
	return `${heading}\n${"x".repeat(length - heading.length - 1)}`;
}

describe("close-fixed-issues changelog evidence limit", () => {
	it("includes complete sections below and exactly at the limit, counting separators", () => {
		const older = section("1.1.1", 10_000);
		for (const [newerLength, expectedTotal] of [[9_997, 19_999], [9_998, 20_000]]) {
			const newer = section("1.1.2", newerLength);
			const result = changelogSince(`${newer}\n${older}`, "1.1.0");

			assert.strictEqual(result.text.length, expectedTotal);
			assert.deepStrictEqual(result.versions, ["1.1.1", "1.1.2"]);
			assert.strictEqual(result.text, `${older}\n\n${newer}`);
		}
		const exact = changelogSince(`${section("1.1.2", 9_998)}\n${older}`, "1.1.0");
		assert.deepStrictEqual(decideAction({ verdict: "fixed", version: "1.1.2", reasoning: "shown" }, exact.versions), {
			close: true,
			version: "1.1.2",
		});
	});

	it("omits evidence above the limit, counting section separators", () => {
		const older = section("1.1.1", 10_000);
		const newer = section("1.1.2", 9_999);
		const result = changelogSince(`${newer}\n${older}`, "1.1.0");

		assert.strictEqual(result.text.length, 10_000);
		assert.deepStrictEqual(result.versions, ["1.1.1"]);
		assert.deepStrictEqual(decideAction({ verdict: "fixed", version: "1.1.2", reasoning: "not shown" }, result.versions), { close: false });
	});

	it("keeps only complete earlier evidence when the next section would be partial", () => {
		const complete = section("1.1.1", 12_000);
		const partial = section("1.1.2", 8_001);
		const invisible = section("1.1.3", 10);
		const result = changelogSince(`${invisible}\n${partial}\n${complete}`, "1.1.0");

		assert.deepStrictEqual(result.versions, ["1.1.1"]);
		assert.strictEqual(result.text, complete);
		assert.deepStrictEqual(decideAction({ verdict: "fixed", version: "1.1.2", reasoning: "partial" }, result.versions), { close: false });
		assert.deepStrictEqual(decideAction({ verdict: "fixed", version: "1.1.3", reasoning: "invisible" }, result.versions), { close: false });
	});
});
