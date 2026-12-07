import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";

const wrapper = path.resolve(__dirname, "../../../../../scripts/smoke-webviews.ts");
const { webviewEntryFiles: entries }: { webviewEntryFiles: string[] } = require("../../../../../scripts/webview-entries.ts");

describe("scripts/smoke-webviews", () => {
	let root: string;
	let staticDir: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "md-smoke-webviews-"));
		staticDir = path.join(root, "static");
		fs.mkdirSync(staticDir);
		fs.writeFileSync(path.join(staticDir, "common.js"), "window.sharedChunkWasExecuted = true;");
		for (const entry of entries) {
			fs.writeFileSync(path.join(staticDir, entry), "if (!window.sharedChunkWasExecuted) missingSharedChunkBinding;");
		}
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

	it("fails when a declared entry bundle is missing", () => {
		fs.rmSync(path.join(staticDir, "worldmap.js"));

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*worldmap\.js/);
	});

	it("fails when the required shared chunk is missing", () => {
		fs.rmSync(path.join(staticDir, "common.js"));

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*common\.js/);
	});

	it("rejects a directory in place of a declared entry", () => {
		fs.rmSync(path.join(staticDir, "worldmap.js"));
		fs.mkdirSync(path.join(staticDir, "worldmap.js"));

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*worldmap\.js/);
	});

	it("passes a complete inventory without evaluating the shared chunk as an entry", () => {

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   focustree\.js/);
		assert.doesNotMatch(String(result.stdout), /common\.js/);
	});

	it("fails the process for a missing binding in the jsdom realm", () => {
		fs.writeFileSync(path.join(staticDir, "focustree.js"), "missingWebviewBinding;");

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL focustree\.js: missingWebviewBinding is not defined/);
		assert.match(String(result.stderr), /webview bundle\(s\) threw a ReferenceError/);
	});

	it("continues to tolerate an absent payload error", () => {
		fs.writeFileSync(path.join(staticDir, "focustree.js"), "window.__missingPayload.value;");

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   focustree\.js \(TypeError after load, ignored\)/);
	});

	it("does not treat a plain object named ReferenceError as an error instance", () => {
		fs.writeFileSync(path.join(staticDir, "focustree.js"), 'throw { name: "ReferenceError", message: "not an Error" };');

		const result = runSmoke();

		assert.ifError(result.error);
		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   focustree\.js \(ReferenceError after load, ignored\)/);
	});
});
