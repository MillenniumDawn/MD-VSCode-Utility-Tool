import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";

const wrapper = path.resolve(__dirname, "../../../../../scripts/smoke-webviews.ts");
const { smokeWebviews }: { smokeWebviews(directory: string, output: Pick<Console, "log" | "error">): number } = require(wrapper);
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

	// Use a fresh DOM for every bundle, but do not start a fresh Node and load jsdom for
	// every fixture. One failing CLI invocation below also checks the actual process boundary.
	function runSmoke() {
		const out: string[] = [];
		const err: string[] = [];
		const status = smokeWebviews(staticDir, {
			log: line => { out.push(String(line)); },
			error: line => { err.push(String(line)); },
		});
		return { status, stdout: out.join("\n"), stderr: err.join("\n") };
	}

	it("fails when a declared entry bundle is missing", () => {
		fs.rmSync(path.join(staticDir, "worldmap.js"));

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*worldmap\.js/);
	});

	it("fails when the required shared chunk is missing", () => {
		fs.rmSync(path.join(staticDir, "common.js"));

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*common\.js/);
	});

	it("rejects a directory in place of a declared entry", () => {
		fs.rmSync(path.join(staticDir, "worldmap.js"));
		fs.mkdirSync(path.join(staticDir, "worldmap.js"));

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stderr), /Missing or invalid required webview file.*worldmap\.js/);
	});

	it("passes a complete inventory without evaluating the shared chunk as an entry", () => {

		const result = runSmoke();

		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /ok   focustree\.js/);
		assert.doesNotMatch(String(result.stdout), /common\.js/);
	});

	it("seeds focusTrees and mios so the payload bundles size their initial selection", () => {
		// The real entries read these globals at module scope (focustree.ts, miopreview.ts) and take
		// their length before any listener is registered; without the seeded arrays that is a TypeError.
		fs.writeFileSync(
			path.join(staticDir, "focustree.js"),
			'if (!Array.isArray(window.focusTrees)) throw new TypeError("focusTrees is not an array"); ' +
				"let focusTrees = window.focusTrees; Math.min(focusTrees.length - 1, 0);",
		);
		fs.writeFileSync(
			path.join(staticDir, "miopreview.js"),
			'if (!Array.isArray(window.mios)) throw new TypeError("mios is not an array"); ' +
				"let mios = window.mios; Math.min(mios.length - 1, 0);",
		);

		const result = runSmoke();

		assert.strictEqual(result.status, 0, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /^ok   focustree\.js$/m);
		assert.match(String(result.stdout), /^ok   miopreview\.js$/m);
	});

	it("fails the process for a missing binding in the jsdom realm", function () {
		this.timeout(12_000); // Covers one real child, including cold jsdom startup.
		fs.writeFileSync(path.join(staticDir, "focustree.js"), "missingWebviewBinding;");

		const result = spawnSync(process.execPath, [wrapper, "--static-dir", staticDir], {
			encoding: "utf8",
			timeout: 10_000,
		});
		assert.ifError(result.error);

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL focustree\.js: missingWebviewBinding is not defined/);
		assert.match(String(result.stderr), /webview bundle\(s\) threw while evaluating/);
	});

	it("fails on a TypeError from an entry bundle instead of ignoring it", () => {
		fs.writeFileSync(path.join(staticDir, "gfx.js"), "window.__missingPayload.value;");

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL gfx\.js: Cannot read properties of undefined \(reading 'value'\)/);
		assert.match(String(result.stderr), /1 webview bundle\(s\) threw while evaluating/);
	});

	it("reports failures in both payload bundles", () => {
		fs.writeFileSync(path.join(staticDir, "focustree.js"), "window.__missingPayload.value;");
		fs.writeFileSync(path.join(staticDir, "miopreview.js"), "window.__missingPayload.value;");

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL focustree\.js: Cannot read properties of undefined \(reading 'value'\)/);
		assert.match(String(result.stdout), /FAIL miopreview\.js: Cannot read properties of undefined \(reading 'value'\)/);
		assert.match(String(result.stderr), /2 webview bundle\(s\) threw while evaluating/);
	});

	it("fails on a thrown object instead of treating it as an ignorable non-Error", () => {
		fs.writeFileSync(path.join(staticDir, "focustree.js"), 'throw { name: "ReferenceError", message: "not an Error" };');

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL focustree\.js: \{ name: 'ReferenceError', message: 'not an Error' \}/);
		assert.match(String(result.stderr), /1 webview bundle\(s\) threw while evaluating/);
	});

	it("fails every bundle when the shared chunk throws while evaluating", () => {
		fs.writeFileSync(path.join(staticDir, "common.js"), 'throw new Error("shared chunk exploded");');

		const result = runSmoke();

		assert.strictEqual(result.status, 1, String(result.stdout) + String(result.stderr));
		assert.match(String(result.stdout), /FAIL focustree\.js: shared chunk common\.js threw: shared chunk exploded/);
		assert.match(
			String(result.stderr),
			new RegExp(String(entries.length) + " webview bundle\\(s\\) threw while evaluating"),
		);
	});
});
