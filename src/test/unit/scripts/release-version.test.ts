import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { createGitRepository } from "../git";

const cli = path.resolve(__dirname, "../../../../../scripts/release-version.ts");

describe("release-version CLI", () => {
	let repo: ReturnType<typeof createGitRepository> | undefined;
	before(function () {
		this.timeout(20_000); // Multiple git.exe starts, outside the CLI assertions' clocks.
		repo = createGitRepository("release-version-");
		const manifest = path.join(repo.directory, "package.json");
		for (const version of ["1.2.10", "1.2.9", "invalid"]) {
			fs.writeFileSync(manifest, JSON.stringify({ version }));
			repo.git("add", "package.json");
			repo.git("commit", "-qm", version);
		}
		// Keep HEAD at the valid pair while preserving the invalid commit for its own case.
		repo.git("branch", "invalid-ref", "HEAD");
		repo.git("checkout", "-q", "--detach", "HEAD^");
		fs.writeFileSync(manifest, JSON.stringify({ version: "3.0.0" }));
	});
	after(() => repo?.dispose());

	function run(...args: string[]) {
		return spawnSync(process.execPath, [cli, ...args], {
			cwd: repo!.directory, encoding: "utf8", timeout: 10_000,
		});
	}
	for (const [name, args, expected] of [
		["reads the working copy only without refs", [], "3.0.0"],
		["compares committed manifests with the higher version first", ["HEAD^", "HEAD"], "1.2.10"],
		["compares committed manifests with the higher version last", ["HEAD", "HEAD^"], "1.2.10"],
	] as const) {
		it(name, function () {
			this.timeout(12_000); // One bounded real CLI, not the setup and all four runs.
			const result = run(...args);
			assert.ifError(result.error);
			assert.equal(result.status, 0, result.stderr);
			assert.equal(result.stdout, `${expected}\n`);
		});
	}
	it("rejects an invalid version in a committed manifest", function () {
		this.timeout(12_000);
		const invalid = run("HEAD", "invalid-ref");
		assert.ifError(invalid.error);
		assert.notEqual(invalid.status, 0);
		assert.equal(invalid.stdout, "");
		assert.match(invalid.stderr, /Not a plain three-part version/);
	});
});
