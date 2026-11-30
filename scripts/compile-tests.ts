// Type-checks both test projects in parallel and fails if either one fails.
//
// Why this exists: `pretest` used to be the shell one-liner
// `tsc -p ./tsconfig.test.json & tsc -p ./tsconfig.webview.test.json & wait`, which could not
// report the truth on either platform. In `sh` a bare `wait` with no operands exits 0 whatever the
// background jobs did, so CI's "Compile tests" step was green no matter what tsc said -- and since
// neither project set `noEmitOnError`, mocha then ran against a build that had failed to
// type-check. In `cmd.exe`, which is what npm uses on Windows, `&` is a sequential separator rather
// than a background operator, so the line ran both compilations and then `wait`, which is not a
// command: local `npm test` aborted in `pretest` every time.
//
// Both children are always started and always awaited. A failure in the first project must not hide
// the second project's diagnostics, because the point of a run is to see every error at once.
// Output is buffered per project and printed after that child exits: two tsc processes writing at
// the same time interleave their multi-line diagnostics into nonsense.
//
// Each project's output directory is emptied before its compiler starts. tsc only ever writes: the
// JS of a source file that was deleted stays behind, still matches the mocha glob and still runs,
// so a local `npm test` measured code that no longer existed while CI, which starts clean, did not.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { nativeTscCommand } from "./native-tsc.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

const projects = ["tsconfig.test.json", "tsconfig.webview.test.json"];

// The compiler is the native TypeScript 7 of the @typescript/native alias -- the `typescript`
// alias is the JavaScript API whose `tsc6` does not type-check the build. native-tsc.ts reads the
// installed package's own bin field and only runs its entry point under node when it has verified
// the file is a JavaScript shim. Either way it is an argument vector with no shell, so the `tsc.cmd`
// that once pushed this toward `shell: true` on Windows stays out of it.
function spawnTsc(project: string) {
	const { command, args } = nativeTscCommand();
	return spawn(command, [...args, "-p", path.join(repoRoot, project)], { cwd: repoRoot });
}

function missing(error: unknown) {
	return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

function normalizedPath(value: string) {
	const normalized = path.normalize(value);
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function isDescendantOrSame(parent: string, candidate: string) {
	const relative = path.relative(
		normalizedPath(parent),
		normalizedPath(candidate),
	);
	return (
		relative === "" ||
		(relative !== ".." &&
			!relative.startsWith(`..${path.sep}`) &&
			!path.isAbsolute(relative))
	);
}

function isStrictDescendant(parent: string, candidate: string) {
	return (
		isDescendantOrSame(parent, candidate) &&
		normalizedPath(parent) !== normalizedPath(candidate)
	);
}

// Find the nearest existing path so a missing nested outDir can still be checked. realpathSync
// resolves every symlink in that path, including ancestors, before the recursive delete starts.
function existingRealAncestor(candidate: string) {
	let current = candidate;
	for (;;) {
		try {
			const stats = fs.lstatSync(current);
			try {
				return fs.realpathSync.native(current);
			} catch (error) {
				if (
					stats.isSymbolicLink() &&
					missing(error)
				) {
					throw new Error(`outDir contains a dangling symlink: ${current}`);
				}
				throw error;
			}
		} catch (error) {
			if (!missing(error)) {
				throw error;
			}
			const parent = path.dirname(current);
			if (parent === current) {
				throw error;
			}
			current = parent;
		}
	}
}

// The directory a project emits into, read from its own tsconfig so the two cannot drift apart.
// The lexical path must be a strict descendant, and its nearest existing real path must not
// escape the repository. This rejects traversal, sibling-prefix paths, and symlink redirection
// outside the repository.
function outputDir(project: string, root = repoRoot) {
	const config = JSON.parse(fs.readFileSync(path.join(root, project), "utf8"));
	const outDir = config.compilerOptions?.outDir;
	if (typeof outDir !== "string" || outDir.trim() === "") {
		throw new Error(`${project} has no compilerOptions.outDir to purge`);
	}
	const resolvedRoot = path.resolve(root);
	const resolved = path.resolve(resolvedRoot, outDir);
	if (!isStrictDescendant(resolvedRoot, resolved)) {
		throw new Error(
			`${project} outDir must be a strict descendant of the repository root`,
		);
	}

	const realRoot = fs.realpathSync.native(resolvedRoot);
	const realAncestor = existingRealAncestor(resolved);
	if (!isDescendantOrSame(realRoot, realAncestor)) {
		throw new Error(`${project} outDir resolves outside the repository root`);
	}
	return resolved;
}

function purge(project: string, root = repoRoot) {
	fs.rmSync(outputDir(project, root), { recursive: true, force: true });
}

// Resolves to the child's exit code, with everything it wrote on either stream. A child that never
// starts -- a missing binary, say -- reports its error the same way rather than rejecting, so one
// broken project still lets the other one finish and print.
function compile(project: string, spawnProject: typeof spawnTsc) {
	return new Promise<{ project: string; code: number; output: string }>((resolve) => {
		let child: ReturnType<typeof spawnTsc>;
		try {
			child = spawnProject(project);
		} catch (error) {
			resolve({ project, code: 1, output: `${error instanceof Error ? error.message : error}\n` });
			return;
		}
		let output = "";

		child.stdout?.on("data", (chunk) => {
			output += chunk.toString();
		});
		child.stderr?.on("data", (chunk) => {
			output += chunk.toString();
		});
		child.on("error", (error) => {
			resolve({ project, code: 1, output: `${output}${error.message}\n` });
		});
		child.on("close", (code) => {
			resolve({ project, code: code === null ? 1 : code, output });
		});
	});
}

async function run(
	projectList = projects,
	spawnProject = spawnTsc,
	purgeProject = purge,
) {
	for (const project of projectList) {
		purgeProject(project);
	}

	const results = await Promise.all(
		projectList.map((project) => compile(project, spawnProject)),
	);

	for (const result of results) {
		const trimmed = result.output.trim();
		process.stdout.write(
			`--- ${result.project} ${result.code === 0 ? "ok" : `FAILED (exit ${result.code})`}\n`,
		);
		if (trimmed) {
			process.stdout.write(`${trimmed}\n`);
		}
	}

	return results.some((result) => result.code !== 0) ? 1 : 0;
}

if (process.argv[1] === import.meta.filename) {
	run().then((code) => {
		process.exit(code);
	});
}

export { compile, outputDir, projects, purge, run, spawnTsc };
