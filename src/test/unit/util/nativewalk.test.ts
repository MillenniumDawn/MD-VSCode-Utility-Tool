import * as assert from "assert";
import * as path from "path";
import * as os from "os";
import * as fs from "fs/promises";
import { mock } from "node:test";
import { CancelledError } from "../../../util/common";
import { walkFilesWithMtime } from "../../../util/nativewalk";

// The object the walk itself holds; `import * as fs` is a copy, so a mock there is never called.
const nodeFs = require("node:fs/promises") as typeof import("node:fs/promises");

// The walk runs on node's own fs, so it is tested against a real directory rather than a fake one.
// A fake would elide exactly the assumptions worth checking: that a Dirent carries no inode, that a
// Windows junction reports isSymbolicLink(), that realpath canonicalises, and that mtime.getTime()
// is the same number vscode's FileStat.mtime reports.

const isWindows = process.platform === "win32";

async function writeFile(root: string, relativePath: string, content = "x") {
	const full = path.join(root, relativePath);
	await fs.mkdir(path.dirname(full), { recursive: true });
	await fs.writeFile(full, content);
	return full;
}

/**
 * Directory links are junctions on Windows, which need no elevation; file links do need Developer
 * Mode, so that test skips on a machine without it rather than going red.
 */
async function tryLink(
	target: string,
	link: string,
	type: "junction" | "file",
): Promise<boolean> {
	try {
		await fs.symlink(target, link, isWindows ? type : type === "junction" ? "dir" : "file");
		return true;
	} catch {
		return false;
	}
}

function sorted(paths: string[]): string[] {
	return [...paths].sort();
}

interface AliasWalkResult {
	relativePaths: string[];
	warnings: string[];
}

/**
 * One walk of `root` in which every path in `siblings` resolves to `shared`, with the realpath of
 * `held` waiting until the other one has answered. The mock touches no disk and no timer, so the
 * other sibling always finishes first and the walk's choice is the only thing left to vary.
 */
async function walkWithHeldRealpath(
	root: string,
	siblings: string[],
	shared: string,
	held: string,
): Promise<AliasWalkResult> {
	const realpath = nodeFs.realpath;
	let otherAnswered!: () => void;
	const answered = new Promise<void>((resolve) => {
		otherAnswered = resolve;
	});

	mock.method(nodeFs, "realpath", async (target: string) => {
		if (!siblings.includes(target)) {
			return realpath(target);
		}
		if (target === held) {
			await answered;
		} else {
			otherAnswered();
		}
		return shared;
	});

	const warnings: string[] = [];
	try {
		const entries = await walkFilesWithMtime(root, {
			recursively: true,
			onWarning: (message) => warnings.push(message),
		});
		return { relativePaths: entries.map((entry) => entry.relativePath), warnings };
	} finally {
		mock.restoreAll();
	}
}

describe("util/nativewalk walkFilesWithMtime", function () {
	let root: string;

	beforeEach(async function () {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "hoi4walk-"));
	});

	afterEach(async function () {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	it("returns names and mtime and size stamps from a single pass", async function () {
		const file = await writeFile(root, "sub/deep/a.txt");
		const when = new Date(Date.UTC(2021, 4, 6, 7, 8, 9));
		await fs.utimes(file, when, when);

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(
			sorted(entries.map((e) => e.relativePath)),
			["sub/deep/a.txt"],
		);
		// getTime(), not mtimeMs: a sub-millisecond fraction here would never compare equal to the
		// whole-millisecond mtime the same file reports through vscode.workspace.fs.
		assert.strictEqual(entries[0]!.stamp.mtime, when.getTime());
		assert.strictEqual(entries[0]!.stamp.size, 1);
		assert.strictEqual(entries[0]!.fsPath, file);
	});

	it("uses forward slashes in relative paths, like the vscode walk it replaces", async function () {
		await writeFile(root, "a/b/c.txt");

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(
			entries.map((e) => e.relativePath),
			["a/b/c.txt"],
		);
	});

	it("lists only the top level when not asked to recurse", async function () {
		await writeFile(root, "top.txt");
		await writeFile(root, "sub/nested.txt");

		const entries = await walkFilesWithMtime(root);

		assert.deepStrictEqual(sorted(entries.map((e) => e.relativePath)), ["top.txt"]);
	});

	it("walks sibling directories concurrently and still lists them in directory order", async function () {
		// Wider than the walk's directory concurrency, with a file directly in the root listed among the
		// directories, so both the fan-out and the interleaving are exercised.
		const names = Array.from({ length: 12 }, (_, i) => `d${i.toString().padStart(2, "0")}`);
		for (const name of names) {
			await writeFile(root, `${name}/inner/f.txt`);
		}
		await writeFile(root, "root.txt");

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(
			sorted(entries.map((e) => e.relativePath)),
			sorted([...names.map((n) => `${n}/inner/f.txt`), "root.txt"]),
		);
		// The root's own files come first, then each subdirectory's files in the order readdir
		// listed the subdirectories, however the concurrent descents happened to complete.
		const listed = (await fs.readdir(root)).filter((n) => n !== "root.txt");
		assert.deepStrictEqual(
			entries.map((e) => e.relativePath),
			["root.txt", ...listed.map((n) => `${n}/inner/f.txt`)],
		);
	});

	it("throws for a root that is not on disk, so the caller can fall back", async function () {
		await assert.rejects(() => walkFilesWithMtime(path.join(root, "nope")));
	});

	it("throws for a root that is a file", async function () {
		const file = await writeFile(root, "root.txt");

		await assert.rejects(() => walkFilesWithMtime(file), { code: "ENOTDIR" });
	});

	it("throws for a root it cannot list, instead of calling it empty", async function () {
		await writeFile(root, "a.txt");
		// chmod stops neither root nor Windows, so the failure comes from the readdir call itself.
		mock.method(nodeFs, "readdir", async () => {
			throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
		});

		await assert.rejects(() => walkFilesWithMtime(root), { code: "EACCES" });
	});

	it("stops at the depth cap and says so once", async function () {
		const deep = Array.from({ length: 6 }, (_, i) => `d${i}`).join("/");
		await writeFile(root, `${deep}/deep.txt`);
		await writeFile(root, "shallow.txt");
		const warnings: string[] = [];

		const entries = await walkFilesWithMtime(root, {
			recursively: true,
			maxDepth: 3,
			onWarning: (m) => warnings.push(m),
		});

		assert.deepStrictEqual(sorted(entries.map((e) => e.relativePath)), ["shallow.txt"]);
		assert.strictEqual(warnings.length, 1);
		assert.ok(warnings[0]!.includes("depth 3"), warnings[0]);
	});

	it("finds a file eight levels down under the default depth cap", async function () {
		const deep = Array.from({ length: 8 }, (_, i) => `d${i}`).join("/");
		await writeFile(root, `${deep}/deep.txt`);

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(entries.map((e) => e.relativePath), [`${deep}/deep.txt`]);
	});

	it("terminates on a directory link that points back at an ancestor", async function () {
		await writeFile(root, "sub/a.txt");
		if (!(await tryLink(root, path.join(root, "sub", "loop"), "junction"))) {
			this.skip();
		}
		const warnings: string[] = [];

		const entries = await walkFilesWithMtime(root, {
			recursively: true,
			onWarning: (m) => warnings.push(m),
		});

		// Without the guard this never returns; with it, the one real file appears exactly once.
		assert.deepStrictEqual(sorted(entries.map((e) => e.relativePath)), ["sub/a.txt"]);
		assert.strictEqual(warnings.length, 1);
		assert.ok(warnings[0]!.includes("already walked"), warnings[0]);
	});

	it("keeps the same winner whichever sibling realpath answers first", async function () {
		await writeFile(root, "alias-a/shared.txt");
		await writeFile(root, "alias-b/shared.txt");

		// Which sibling wins is a question about the listing order, so take it from readdir rather
		// than assuming it sorts.
		const siblings = (await fs.readdir(root)).map((name) => path.join(root, name));
		assert.deepStrictEqual(
			sorted(siblings),
			sorted([path.join(root, "alias-a"), path.join(root, "alias-b")]),
		);
		// Both answer with one folder that is not the walk's root, so whichever of them is claimed
		// second is the duplicate -- a sibling of the first, not a cycle back to an ancestor.
		const shared = path.join(root, "same-folder");
		const winner = path.basename(siblings[0]!);
		const skipped = path.basename(siblings[1]!);

		const listedFirstAnswersFirst = await walkWithHeldRealpath(root, siblings, shared, siblings[1]!);
		const listedLastAnswersFirst = await walkWithHeldRealpath(root, siblings, shared, siblings[0]!);

		// The same folder once, through the sibling readdir listed first, whichever realpath was
		// allowed to answer first.
		assert.deepStrictEqual(listedFirstAnswersFirst.relativePaths, [`${winner}/shared.txt`]);
		assert.deepStrictEqual(
			listedLastAnswersFirst.relativePaths,
			listedFirstAnswersFirst.relativePaths,
		);
		assert.strictEqual(listedFirstAnswersFirst.warnings.length, 1);
		assert.deepStrictEqual(listedLastAnswersFirst.warnings, listedFirstAnswersFirst.warnings);
		assert.ok(
			listedFirstAnswersFirst.warnings[0]!.includes(path.join(root, skipped)),
			listedFirstAnswersFirst.warnings[0],
		);
		assert.ok(
			listedFirstAnswersFirst.warnings[0]!.includes("already walked"),
			listedFirstAnswersFirst.warnings[0],
		);
	});

	it("keeps the same winner when two parents link to one folder in either realpath order", async function () {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "hoi4walk-out-"));
		try {
			await writeFile(outside, "shared.txt");
			await fs.mkdir(path.join(root, "parent-a"), { recursive: true });
			await fs.mkdir(path.join(root, "parent-b"), { recursive: true });
			if (
				!(await tryLink(outside, path.join(root, "parent-a", "link"), "junction")) ||
				!(await tryLink(outside, path.join(root, "parent-b", "link"), "junction"))
			) {
				this.skip();
			}

			// The rule is breadth-first listing order: the parent listed first by readdir(root) claims
			// the linked folder, and the other parent's link is the skipped path.
			const parents = (await fs.readdir(root)).map((name) => path.join(root, name));
			assert.deepStrictEqual(
				sorted(parents.map((p) => path.basename(p))),
				["parent-a", "parent-b"],
			);
			const firstParent = parents[0]!;
			const secondParent = parents[1]!;
			const firstLink = path.join(firstParent, "link");
			const secondLink = path.join(secondParent, "link");
			const shared = await fs.realpath(outside);

			const otherAnswersFirst = await walkWithHeldRealpath(
				root,
				[firstLink, secondLink],
				shared,
				secondLink,
			);
			const heldAnswersFirst = await walkWithHeldRealpath(
				root,
				[firstLink, secondLink],
				shared,
				firstLink,
			);

			const expected = [`${path.basename(firstParent)}/link/shared.txt`];
			assert.deepStrictEqual(otherAnswersFirst.relativePaths, expected);
			assert.deepStrictEqual(heldAnswersFirst.relativePaths, expected);
			assert.strictEqual(otherAnswersFirst.warnings.length, 1);
			assert.deepStrictEqual(heldAnswersFirst.warnings, otherAnswersFirst.warnings);
			assert.ok(
				otherAnswersFirst.warnings[0]!.includes(secondLink),
				otherAnswersFirst.warnings[0],
			);
			assert.ok(
				otherAnswersFirst.warnings[0]!.includes("already walked"),
				otherAnswersFirst.warnings[0],
			);
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});

	it("keeps a folder named with a backslash apart from the nested folder it reads like", async function () {
		if (isWindows) {
			this.skip(); // a backslash is a separator there, not a name character
		}
		await writeFile(root, "a\\b/x.txt");
		await writeFile(root, "a/b/y.txt");
		const warnings: string[] = [];

		const entries = await walkFilesWithMtime(root, {
			recursively: true,
			onWarning: (m) => warnings.push(m),
		});

		assert.deepStrictEqual(sorted(entries.map((e) => e.relativePath)), ["a/b/y.txt", "a\\b/x.txt"]);
		assert.deepStrictEqual(warnings, []);
	});

	it("walks a directory reached through a link", async function () {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "hoi4walk-out-"));
		try {
			await writeFile(outside, "linked.txt");
			if (!(await tryLink(outside, path.join(root, "viaLink"), "junction"))) {
				this.skip();
			}

			const entries = await walkFilesWithMtime(root, { recursively: true });

			// The vscode.workspace.fs walk drops this: its FileType is Directory|SymbolicLink, which
			// matches neither of the two values it compares against.
			assert.deepStrictEqual(
				sorted(entries.map((e) => e.relativePath)),
				["viaLink/linked.txt"],
			);
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});

	it("includes a file reached through a link", async function () {
		const target = await writeFile(root, "real.txt");
		if (!(await tryLink(target, path.join(root, "link.txt"), "file"))) {
			this.skip(); // file symlinks need Developer Mode on Windows
		}

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(
			sorted(entries.map((e) => e.relativePath)),
			["link.txt", "real.txt"],
		);
	});

	it("skips a broken link instead of failing the walk", async function () {
		await writeFile(root, "real.txt");
		if (!(await tryLink(path.join(root, "gone.txt"), path.join(root, "dangling.txt"), "file"))) {
			this.skip();
		}

		const entries = await walkFilesWithMtime(root, { recursively: true });

		assert.deepStrictEqual(sorted(entries.map((e) => e.relativePath)), ["real.txt"]);
	});

	it("leaves out what it may not read, and names the folder it could not list", async function () {
		if (isWindows || process.getuid?.() === 0) {
			this.skip(); // neither honours the permission bits this takes away
		}
		await writeFile(root, "open.txt");
		await writeFile(root, "closed/a.txt");
		await writeFile(root, "listed/b.txt");
		await writeFile(root, "listed/sub/c.txt");
		const closed = path.join(root, "closed");
		const listed = path.join(root, "listed");
		// `closed` cannot be listed at all. `listed` can, but nothing in it can be reached.
		await fs.chmod(closed, 0o000);
		await fs.chmod(listed, 0o400);
		const warnings: string[] = [];

		try {
			const entries = await walkFilesWithMtime(root, {
				recursively: true,
				onWarning: (m) => warnings.push(m),
			});

			assert.deepStrictEqual(entries.map((e) => e.relativePath), ["open.txt"]);
			assert.strictEqual(warnings.length, 1);
			assert.ok(warnings[0]!.startsWith(`Failed to read directory ${closed}`), warnings[0]);
		} finally {
			await fs.chmod(closed, 0o700);
			await fs.chmod(listed, 0o700);
		}
	});

	it("rejects with CancelledError rather than returning what it had", async function () {
		await writeFile(root, "a.txt");

		await assert.rejects(
			() => walkFilesWithMtime(root, { token: { isCancellationRequested: true } }),
			CancelledError,
		);
	});

	it("rejects when the token flips part-way through", async function () {
		await writeFile(root, "sub/a.txt");
		await writeFile(root, "sub/b.txt");
		let reads = 0;
		const token = {
			// False for the very first check, true from then on, so the walk starts and is cut off.
			get isCancellationRequested() {
				return ++reads > 1;
			},
		};

		await assert.rejects(
			() => walkFilesWithMtime(root, { recursively: true, token }),
			CancelledError,
		);
	});
});
