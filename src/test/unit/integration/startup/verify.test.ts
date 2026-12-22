import * as assert from "node:assert/strict";
import { launchFailure, parseSettings, verifyPair } from "../../../integration/startup/verify";

describe("startup benchmark", () => {
	function sample(parsed: number) {
		return {
			config: { gfxIndex: true },
			images: { jobs: 45 },
			indexes: [
				"[Timer] gfxIndex.global: 1ms total (list=1ms) | 0 files, 0 parsed",
				`[Timer] sharedFocusIndex.workspace: 7ms total (list=2ms, cache=5ms) | 2 files, ${parsed} parsed`,
				`[Timer] gfxIndex.workspace: 4ms total (list=2ms, parse=2ms) | 2 files, ${parsed} parsed`,
			],
		};
	}

	it("requires a full cold parse and a full restore of both workspace indexes", () => {
		verifyPair(sample(2), sample(0));
		assert.throws(() => verifyPair(sample(0), sample(0)), /cold sharedFocusIndex/);
		assert.throws(() => verifyPair(sample(2), sample(1)), /files from cache/);
		const missing = sample(0);
		missing.indexes.pop();
		assert.throws(() => verifyPair(sample(2), missing), /gfxIndex workspace build/);
	});

	it("rejects different settings, file counts or decode workloads", () => {
		const changed = sample(0);
		changed.indexes[2] = changed.indexes[2].replace("2 files", "1 files");
		assert.throws(() => verifyPair(sample(2), changed), /gfxIndex files from cache/);
		assert.throws(() => verifyPair(sample(2), { ...sample(0), config: {} }), /settings changed/);
		assert.throws(() => verifyPair(sample(2), { ...sample(0), images: { jobs: 0 } }), /image workloads/);
	});

	it("takes extra settings only as a JSON object", () => {
		assert.deepEqual(parseSettings(undefined), {});
		assert.deepEqual(parseSettings('{"mdHoi4Utilities.imageDecodeWorkers": 1}'), { "mdHoi4Utilities.imageDecodeWorkers": 1 });
		for (const text of ["[1]", "null", "1", '"a"']) {
			assert.throws(() => parseSettings(text), /must be a JSON object/, text);
		}
		assert.throws(() => parseSettings("{workers: 1}"), /not JSON/);
	});

	describe("a failed launch", () => {
		const logs = ["/out/cached.log", "/out/profile/logs"];
		for (const [name, result, expected] of [
			["quotes the error the suite wrote", JSON.stringify({ phase: "cached", error: "Error: Expected startup without a restored preview" }),
				"The cached launch failed: Error: Expected startup without a restored preview"],
			["points at the logs when the suite wrote nothing", undefined,
				"The cached editor failed without a reason from the benchmark suite. See /out/cached.log and /out/profile/logs."],
			["points at the logs when the result holds no error", JSON.stringify({ phase: "cached", iconStylesMs: 1 }),
				"The cached editor failed without a reason from the benchmark suite. See /out/cached.log and /out/profile/logs."],
		] as const) {
			it(name, () => {
				assert.equal(launchFailure("cached", result, logs), expected);
			});
		}
	});
});
