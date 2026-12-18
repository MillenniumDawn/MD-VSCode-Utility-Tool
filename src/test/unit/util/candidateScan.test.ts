import * as assert from "assert";
import { scanCandidatesUntilResolved } from "../../../util/candidateScan";
import { CancelledError } from "../../../util/common";

const candidates = ["c1", "c2", "c3", "c4", "c5", "c6"];

function missingFile(): Error {
	return Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
}

describe("util/candidateScan scanCandidatesUntilResolved", () => {
	it("stops once a batch accounted for every name", async () => {
		const unresolved = new Set(["wanted"]);
		const loaded: string[] = [];
		const delivered: string[] = [];

		await scanCandidatesUntilResolved(
			candidates,
			unresolved,
			async (candidate) => {
				loaded.push(candidate);
				return candidate;
			},
			(candidate) => {
				delivered.push(candidate);
				unresolved.delete("wanted");
			},
			{ batchSize: 2 },
		);

		assert.deepStrictEqual(loaded, ["c1", "c2"]);
		assert.deepStrictEqual(delivered, ["c1", "c2"]);
	});

	it("skips a candidate whose load fails and delivers the rest in candidate order", async () => {
		const delivered: string[] = [];

		await scanCandidatesUntilResolved(
			candidates,
			new Set(["never"]),
			async (candidate) => {
				if (candidate === "c2" || candidate === "c5") {
					throw missingFile();
				}
				return candidate;
			},
			(candidate, value) => {
				delivered.push(`${candidate}=${value}`);
			},
			{ batchSize: 2 },
		);

		assert.deepStrictEqual(delivered, ["c1=c1", "c3=c3", "c4=c4", "c6=c6"]);
	});

	it("rejects with CancelledError between batches and delivers nothing further", async () => {
		const token = { isCancellationRequested: false };
		const loaded: string[] = [];
		const delivered: string[] = [];

		const scan = scanCandidatesUntilResolved(
			candidates,
			new Set(["never"]),
			async (candidate) => {
				loaded.push(candidate);
				return candidate;
			},
			(candidate) => {
				delivered.push(candidate);
				if (candidate === "c2") {
					token.isCancellationRequested = true;
				}
			},
			{ batchSize: 2, token },
		);

		await assert.rejects(scan, CancelledError);
		assert.deepStrictEqual(delivered, ["c1", "c2"]);
		assert.deepStrictEqual(loaded, ["c1", "c2"]);
	});

	it("loads nothing when it is cancelled before it starts", async () => {
		let loads = 0;

		const scan = scanCandidatesUntilResolved(
			candidates,
			new Set(["never"]),
			async () => {
				loads++;
			},
			() => assert.fail("onLoaded must not be called"),
			{ token: { isCancellationRequested: true } },
		);

		await assert.rejects(scan, CancelledError);
		assert.strictEqual(loads, 0);
	});

	it("rejects instead of delivering a batch whose last load finished after the cancel", async () => {
		const token = { isCancellationRequested: false };

		const scan = scanCandidatesUntilResolved(
			candidates,
			new Set(["never"]),
			async (candidate) => {
				if (candidate === "c2") {
					token.isCancellationRequested = true;
				}
				return candidate;
			},
			() => assert.fail("onLoaded must not be called"),
			{ batchSize: 2, token },
		);

		await assert.rejects(scan, CancelledError);
	});

	it("does not treat a load that failed because of the cancel as a missing file", async () => {
		const token = { isCancellationRequested: false };

		const scan = scanCandidatesUntilResolved(
			candidates,
			new Set(["never"]),
			async (candidate) => {
				if (candidate === "c2") {
					token.isCancellationRequested = true;
					throw missingFile();
				}
				return candidate;
			},
			() => assert.fail("onLoaded must not be called"),
			{ batchSize: 2, token },
		);

		await assert.rejects(scan, CancelledError);
	});
});
