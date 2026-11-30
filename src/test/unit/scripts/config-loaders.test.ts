import * as assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";

describe("Node 24 build configs", function () {
	this.timeout(15_000);
	for (const [file, cli, args, config] of [
		["webpack.config.mts", "webpack-cli/bin/cli.js", ["configtest"], "export default { name: marker };"],
		["eslint.config.mts", "eslint/bin/eslint.js", ["--flag", "unstable_native_nodejs_ts_config", "--print-config", "fixture.js"], "export default [{ name: marker }];"],
	] as const) {
		it(`discovers ${file} without a build or local dependencies`, () => {
			const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "md-config-"));
			const configPath = path.join(cwd, file);
			try {
				fs.writeFileSync(configPath, `const marker: string = 'fixture';\n${config}\n`);
				const bin = path.resolve("node_modules", cli);
				const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8" });
				assert.ifError(result.error);
				assert.strictEqual(result.status, 0, result.stdout + result.stderr);
			} finally {
				fs.unlinkSync(configPath);
				fs.rmdirSync(cwd);
			}
		});
	}
});
