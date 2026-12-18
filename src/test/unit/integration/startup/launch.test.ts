import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { failedLaunchReason, startupLaunchArgs, writeFailureResult } from "../../../integration/startup/launch";

describe("startup benchmark launch", () => {
	it("forces X11 on Linux so xvfb-run is not bypassed by a Wayland session", () => {
		const linux = startupLaunchArgs("/mod", "/profile", "/out", "linux");
		assert.ok(linux.includes("--ozone-platform=x11"));
		assert.ok(linux.includes("--disable-extensions"));
		assert.ok(linux.includes("--new-window"));
		assert.ok(linux.includes("--user-data-dir=/profile"));
		assert.ok(linux.includes("--extensions-dir=/out/extensions"));
		assert.equal(linux[0], "/mod");

		assert.equal(startupLaunchArgs("/mod", "/profile", "/out", "win32").includes("--ozone-platform=x11"), false);
		assert.equal(startupLaunchArgs("/mod", "/profile", "/out", "darwin").includes("--ozone-platform=x11"), false);
	});

	it("reads the reason the suite recorded for a failed launch", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "startup-result-"));
		try {
			const resultPath = path.join(dir, "cached.json");
			writeFailureResult(resultPath, "cached", new Error("Expected a ready focus tree"), { fixture: "common/national_focus/05_france.txt" });

			const written = JSON.parse(fs.readFileSync(resultPath, "utf8"));
			assert.equal(written.failed, true);
			assert.equal(written.phase, "cached");
			assert.equal(written.inputs.fixture, "common/national_focus/05_france.txt");
			assert.equal(written.error.message, "Expected a ready focus tree");

			const reason = failedLaunchReason(resultPath);
			assert.ok(reason?.startsWith("Expected a ready focus tree"), reason);
			assert.ok(reason?.includes("Error: Expected a ready focus tree"), reason);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("returns no reason for a successful result or a missing one", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "startup-result-"));
		try {
			const okPath = path.join(dir, "cold.json");
			fs.writeFileSync(okPath, JSON.stringify({ phase: "cold", preview: { ready: { ms: 1 } } }));
			assert.equal(failedLaunchReason(okPath), undefined);
			assert.equal(failedLaunchReason(path.join(dir, "missing.json")), undefined);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
