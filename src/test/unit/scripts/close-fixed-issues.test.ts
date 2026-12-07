import * as assert from "assert";

const {
	changelogSince,
	decideAction,
	run,
	outdatedVersionLabel,
} = require("../../../../../scripts/close-fixed-issues.ts");

function section(version: string, length: number) {
	const heading = `v${version}`;
	return `${heading}\n${"x".repeat(length - heading.length - 1)}`;
}

type TestIssue = {
	number: number;
	title: string;
	body: string;
	state: string;
	comments: { body: string }[];
	labels: { name: string }[];
	stateEventCount: number;
};

function reportIssue(overrides: Partial<TestIssue> = {}): TestIssue {
	return {
		number: 817,
		title: "Broken report",
		body: "### Extension version\n1.1.0\n\nOriginal details",
		state: "OPEN",
		comments: [],
		labels: [{ name: outdatedVersionLabel }],
		stateEventCount: 2,
		...overrides,
	};
}

async function decideDuringRun(update: (issue: ReturnType<typeof reportIssue>) => ReturnType<typeof reportIssue> | undefined) {
	const initial = reportIssue();
	let finalIssue: ReturnType<typeof reportIssue> | undefined = initial;
	let issueReads = 0;
	let releaseJudge!: () => void;
	let closeCalls = 0;
	const previousKey = process.env.OPENROUTER_API_KEY;
	const previousRepo = process.env.GITHUB_REPOSITORY;
	process.env.OPENROUTER_API_KEY = "test-key";
	process.env.GITHUB_REPOSITORY = "owner/repo";
	try {
		const running = run({ budgetMs: 10_000 }, {
			listOpenIssueNumbers: () => [817],
			issueDetails: () => ++issueReads === 1 ? initial : finalIssue,
			judge: async () => {
				await new Promise<void>((resolve) => { releaseJudge = resolve; });
				return { verdict: "fixed", version: "1.1.1", reasoning: "Evidence matches." };
			},
			closeIssue: () => { closeCalls++; },
			changelogText: "v1.1.1\n  Bugfixes:\n- Fixed the reported problem.",
		});
		finalIssue = update(initial);
		releaseJudge();
		await running;
		return { closeCalls, issueReads };
	} finally {
		if (previousKey === undefined) {
			delete process.env.OPENROUTER_API_KEY;
		} else {
			process.env.OPENROUTER_API_KEY = previousKey;
		}
		if (previousRepo === undefined) {
			delete process.env.GITHUB_REPOSITORY;
		} else {
			process.env.GITHUB_REPOSITORY = previousRepo;
		}
	}
}

describe("close-fixed-issues revalidation", () => {
	it("does not close when the report content changes while the judge is pending", async () => {
		const result = await decideDuringRun((issue) => ({ ...issue, body: `${issue.body} edited` }));
		assert.strictEqual(result.closeCalls, 0);
		assert.strictEqual(result.issueReads, 2);
	});

	it("does not close when the outdated-version label is removed", async () => {
		const result = await decideDuringRun((issue) => ({ ...issue, labels: [] }));
		assert.strictEqual(result.closeCalls, 0);
	});

	it("detects a close and reopen during judging even when the final state is open", async () => {
		const result = await decideDuringRun((issue) => ({ ...issue, stateEventCount: issue.stateEventCount + 2 }));
		assert.strictEqual(result.closeCalls, 0);
	});

	it("closes unchanged eligible report once after a fresh read", async () => {
		const result = await decideDuringRun((issue) => issue);
		assert.strictEqual(result.closeCalls, 1);
		assert.strictEqual(result.issueReads, 2);
	});

	it("fails closed when the fresh read fails", async () => {
		const result = await decideDuringRun(() => undefined);
		assert.strictEqual(result.closeCalls, 0);
	});
});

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
