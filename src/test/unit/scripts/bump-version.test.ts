import * as assert from "assert";

const { appendBullets, prependChangelog } = require("../../../../../scripts/bump-version.ts");

describe("changelog bullet placement", () => {
	it("keeps both requested headings on creation but only the first occurrence on refresh", () => {
		const bullets = [
			{ text: "Fix the preview", section: "Bugfixes" },
			{ text: "- Fix the preview.", section: "Functionality" },
		];
		assert.strictEqual(prependChangelog("", "1.2.0", bullets),
			"v1.2.0\n\n  Functionality:\n\n- Fix the preview.\n\n  Bugfixes:\n\n- Fix the preview.\n");
		assert.strictEqual(appendBullets("v1.2.0\n", "1.2.0", bullets),
			"v1.2.0\n\n  Bugfixes:\n\n- Fix the preview.\n");
	});
});
