import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";

const { changedLines, evaluate, gitDiff, parseLcov } = require("../../../../../scripts/diff-coverage.ts");

describe("scripts/diff-coverage", () => {
	it("merges duplicate normalized source records regardless of their order", () => {
		const records = [
			["SF:src/foo.ts", "DA:1,0", "DA:2,3", "end_of_record"],
			["SF:/repo/src/foo.ts", "DA:1,1", "DA:3,0", "end_of_record"],
		];
		const parseRecords = (orderedRecords: string[][]) =>
			parseLcov(orderedRecords.flat().join("\n"), "/repo");
		const firstOrder = parseRecords(records);
		const reverseOrder = parseRecords([...records].reverse());

		assert.deepStrictEqual([...firstOrder.keys()], ["src/foo.ts"]);
		assert.deepStrictEqual([...firstOrder], [...reverseOrder]);
		assert.deepStrictEqual([...firstOrder.get("src/foo.ts")], [[1, 1], [2, 3], [3, 0]]);

		const changed = new Map([["src/foo.ts", new Set([1, 2, 3])]]);
		for (const coverage of [firstOrder, reverseOrder]) {
			const result = evaluate(coverage, changed, 80);
			assert.strictEqual(result.measured, 3);
			assert.strictEqual(result.covered, 2);
			assert.deepStrictEqual(result.uncovered, [{ file: "src/foo.ts", line: 3 }]);
		}
	});

	it("reads actual Git diff paths, edits, and rename classifications", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "diff-coverage-"));
		const ordinary = ["src/café.ts", "src/name with spaces.ts", "src/old-name.ts", "src/pure-old.ts"];
		const special = process.platform === "win32" ? [] : ['src/a"quote.ts', "src/tab\tname.ts"];
		const files = [...ordinary, ...special];
		const write = (file: string, contents: string) => {
			const fullPath = path.join(root, file);
			fs.mkdirSync(path.dirname(fullPath), { recursive: true });
			fs.writeFileSync(fullPath, contents);
		};
		const git = (args: string[]) => execFileSync("git", args, {
			cwd: root,
			stdio: "ignore",
			env: { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" },
		});
		try {
			git(["init", "-q"]);
			for (const file of files) {
				const seed = file === ordinary[2] ? "rename seed" : file === ordinary[3] ? "pure rename seed" : "common second";
				write(file, `common first\n${seed}\ncommon third\ncommon fourth\ncommon fifth\n`);
			}
			git(["add", "--", ...files]);
			git(["commit", "-qm", "base"]);

			write(ordinary[0], "changed accent\ncommon second\ncommon third\ncommon fourth\ncommon fifth\n");
			write(ordinary[1], "common first\n++ b/src/not-a-header.ts\ncommon third\ncommon fourth\ncommon fifth\n");
			fs.renameSync(path.join(root, ordinary[2]), path.join(root, "src/new-name.ts"));
			write("src/new-name.ts", "common first\nrenamed edit\ncommon third\ncommon fourth\ncommon fifth\n");
			fs.renameSync(path.join(root, ordinary[3]), path.join(root, "src/pure-new.ts"));
			for (const file of special) {
				write(file, "changed special\ncommon second\ncommon third\ncommon fourth\ncommon fifth\n");
			}

			git(["add", "-A", "--", "src"]);
			const diff = gitDiff("HEAD", root, ["src"]);
			assert.match(diff, /rename to src\/new-name\.ts/);
			assert.match(diff, /rename to src\/pure-new\.ts/);
			const changed = changedLines(diff);
			const destinations = [ordinary[0], ordinary[1], "src/new-name.ts", ...special];
			for (const destination of destinations) {
				assert.deepStrictEqual([...changed.get(destination) ?? []], [destination === ordinary[1] || destination === "src/new-name.ts" ? 2 : 1]);
			}
			assert.deepStrictEqual([...changed.get("src/pure-new.ts") ?? []], []);
			const lcov = destinations.map((file) => `SF:${file}\nDA:${file === ordinary[1] || file === "src/new-name.ts" ? 2 : 1},0\nend_of_record`).join("\n");
			const result = evaluate(parseLcov(lcov, root), changed, 80);
			assert.strictEqual(result.measured, destinations.length);
			assert.deepStrictEqual(
				result.uncovered.map(({ file, line }: { file: string; line: number }) => `${file}:${line}`).sort(),
				destinations.map((file) => `${file}:${file === ordinary[1] || file === "src/new-name.ts" ? 2 : 1}`).sort(),
			);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
