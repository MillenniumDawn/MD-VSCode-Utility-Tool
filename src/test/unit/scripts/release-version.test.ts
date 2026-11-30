import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { createGitRepository } from "../git";

const cli = path.resolve(__dirname, "../../../../../scripts/release-version.ts");

describe("release-version CLI", () => {
	it("compares committed manifests before checkout and reads the working copy only without refs", () => {
		const repo = createGitRepository("release-version-");
		try {
			const manifest = path.join(repo.directory, "package.json");
			const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: repo.directory, encoding: "utf8" });
			for (const version of ["1.2.10", "1.2.9"]) {
				fs.writeFileSync(manifest, JSON.stringify({ version }));
				repo.git("add", "package.json");
				repo.git("commit", "-qm", version);
			}
			fs.writeFileSync(manifest, JSON.stringify({ version: "3.0.0" }));
			for (const [args, expected] of [[[], "3.0.0"], [["HEAD^", "HEAD"], "1.2.10"], [["HEAD", "HEAD^"], "1.2.10"]] as const) {
				const result = run(...args);
				assert.equal(result.status, 0, result.stderr);
				assert.equal(result.stdout, `${expected}\n`);
			}
			fs.writeFileSync(manifest, JSON.stringify({ version: "invalid" }));
			repo.git("commit", "-qam", "invalid version");
			const invalid = run("HEAD^", "HEAD");
			assert.notEqual(invalid.status, 0);
			assert.equal(invalid.stdout, "");
			assert.match(invalid.stderr, /Not a plain three-part version/);
		} finally {
			repo.dispose();
		}
	});
});
