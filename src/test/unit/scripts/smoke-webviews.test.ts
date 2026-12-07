import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";

const wrapper = path.resolve(__dirname, "../../../../../scripts/smoke-webviews.ts");

describe("scripts/smoke-webviews", () => {
	let root: string;
	let staticDir: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "md-smoke-webviews-"));
		staticDir = path.join(root, "static");
		fs.mkdirSync(staticDir);
		fs.writeFileSync(path.join(staticDir, "common.js"), "");
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	function runSmoke(): ReturnType<typeof spawnSync> {
		return spawnSync(process.execPath, [wrapper, "--static-dir", staticDir], {
			encoding: "utf8",
			timeout: 10_000,
		});
	}

	it("fails the process for a missing binding in the jsdom realm", () => {
		fs.writeFileSync(path.join(staticDir, "entry.js"), "missingWebviewBinding;");

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL entry\.js: missingWebviewBinding is not defined/);
		assert.match(String(result.stderr), /webview bundle\(s\) threw a ReferenceError/);
	});

	it("continues to tolerate an absent payload error", () => {
		fs.writeFileSync(path.join(staticDir, "entry.js"), "window.__missingPayload.value;");

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   entry\.js \(TypeError after load, ignored\)/);
	});

	it("does not treat a plain object named ReferenceError as an error instance", () => {
		fs.writeFileSync(path.join(staticDir, "entry.js"), 'throw { name: "ReferenceError", message: "not an Error" };');

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   entry\.js \(ReferenceError after load, ignored\)/);
	});
});
