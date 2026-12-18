import * as assert from "assert";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import type * as vscode from "vscode";
import { handOver } from "../host";
import * as fileloader from "../../../util/fileloader";
import { listIndexFiles } from "../../../util/indexListing";
import type { ModOrHoi4FileEntry } from "../../../util/fileloader";

type Resolve = typeof fileloader.getFilePathFromModOrHOI4;
type ListEntries = typeof fileloader.listFileEntriesFromModOrHOI4;

// The two seams the listing calls out to, patchable per test and restored after each.
const seams = fileloader as unknown as {
	listFileEntriesFromModOrHOI4: ListEntries;
	getFilePathFromModOrHOI4: Resolve;
};

function uri(fsPath: string): vscode.Uri {
	return {
		scheme: "file",
		path: fsPath,
		fsPath,
		toString: () => `file://${fsPath}`,
	} as unknown as vscode.Uri;
}

/** A file the listing found but could not date, as the web build and remote installs report them. */
function undated(relativePath: string, foundAt: string): ModOrHoi4FileEntry {
	return { relativePath, uri: uri(foundAt), stamp: undefined };
}

function uriless(relativePath: string): ModOrHoi4FileEntry {
	return {
		relativePath,
		uri: undefined as unknown as vscode.Uri,
		stamp: undefined,
	};
}

// A stat that really answers, so "the file is gone" is the filesystem's refusal rather than a mock
// throwing: workspace.fs.stat rejects for a path that is not there, and getFileStamps reads that as
// no stamp at all.
function handOverRealStats(): void {
	handOver({
		workspace: {
			fs: {
				stat: async (target: vscode.Uri) => {
					const stat = await fs.stat(target.fsPath);
					return {
						type: stat.isDirectory() ? 2 : 1,
						mtime: stat.mtimeMs,
						ctime: stat.ctimeMs,
						size: stat.size,
					};
				},
			},
		},
	});
}

describe("util/indexListing listIndexFiles", function () {
	let originalListEntries: ListEntries;
	let originalResolve: Resolve;

	beforeEach(function () {
		originalListEntries = fileloader.listFileEntriesFromModOrHOI4;
		originalResolve = fileloader.getFilePathFromModOrHOI4;
	});

	afterEach(function () {
		seams.listFileEntriesFromModOrHOI4 = originalListEntries;
		seams.getFilePathFromModOrHOI4 = originalResolve;
	});

	it("stats a file where the listing found it instead of resolving it again", async function () {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "index-listing-overlay-"));
		try {
			const parentFile = path.join(root, "parent", "common", "shared.txt");
			const workspaceFile = path.join(root, "workspace", "common", "shared.txt");
			for (const file of [parentFile, workspaceFile]) {
				await fs.mkdir(path.dirname(file), { recursive: true });
				await fs.writeFile(file, file);
			}
			await fs.utimes(parentFile, new Date("2024-01-02T03:04:05Z"), new Date("2024-01-02T03:04:05Z"));
			await fs.utimes(workspaceFile, new Date("2025-06-07T08:09:10Z"), new Date("2025-06-07T08:09:10Z"));
			const parentMtime = (await fs.stat(parentFile)).mtimeMs;
			const workspaceMtime = (await fs.stat(workspaceFile)).mtimeMs;
			handOverRealStats();
			let resolveCalls = 0;
			seams.getFilePathFromModOrHOI4 = async () => {
				resolveCalls++;
				// What the scoped resolve finds today: the parent's copy, not the workspace's.
				return uri(parentFile);
			};
			seams.listFileEntriesFromModOrHOI4 = async () => [undated("shared.txt", parentFile)];

			const listing = await listIndexFiles({
				roots: ["common"],
				options: {
					workspace: false,
					hoi4: false,
					parentModUris: [uri(path.join(root, "parent"))],
				},
			});

					assert.strictEqual(resolveCalls, 0, "the listed URI is enough to stat");
					assert.deepStrictEqual(listing.stamps.get("common/shared.txt"), {
						mtime: parentMtime,
						size: Buffer.byteLength(parentFile),
					});
					assert.notStrictEqual(parentMtime, workspaceMtime, "the two copies are distinguishable");
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	it("leaves a file deleted between the listing and its stat absent, not zero", async function () {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "index-listing-vanished-"));
		try {
			const file = path.join(root, "common", "gone.txt");
			await fs.mkdir(path.dirname(file), { recursive: true });
			await fs.writeFile(file, "listed before it went");
			handOverRealStats();
			let resolveCalls = 0;
			seams.getFilePathFromModOrHOI4 = async () => {
				resolveCalls++;
				return uri(file);
			};
			seams.listFileEntriesFromModOrHOI4 = async () => [undated("gone.txt", file)];
			await fs.rm(file);
			// What the editor's stat does for a path that is no longer there.
			await assert.rejects(() => fs.stat(file), { code: "ENOENT" });

			const listing = await listIndexFiles({ roots: ["common"], options: {} });

			// computeStaleFiles reads an absent stamp as a file that is gone; zero would keep it.
			assert.strictEqual(resolveCalls, 0);
			assert.strictEqual(listing.stamps.has("common/gone.txt"), false);
			assert.ok(listing.filePaths.includes("common/gone.txt"), "the manifest still records it");
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	it("resolves an entry that came back without a URI inside the listing's sources", async function () {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "index-listing-fallback-"));
		try {
			const file = path.join(root, "common", "undated.txt");
			await fs.mkdir(path.dirname(file), { recursive: true });
			await fs.writeFile(file, "dated by the fallback");
			handOverRealStats();
			const parentModUris = [uri(path.join(root, "parent"))];
			const seen: { relativePath: string; options?: unknown }[] = [];
			seams.getFilePathFromModOrHOI4 = async (relativePath, options) => {
				seen.push({ relativePath, options });
				return relativePath === "common/undated.txt" ? uri(file) : undefined;
			};
			seams.listFileEntriesFromModOrHOI4 = async () => [
				uriless("undated.txt"),
				uriless("gone.txt"),
			];

			const listing = await listIndexFiles({
				roots: ["common"],
				options: { workspace: false, hoi4: false, parentModUris },
			});

			assert.deepStrictEqual(
				seen.map((call) => call.relativePath).sort(),
				["common/gone.txt", "common/undated.txt"],
			);
			// Still the listing's own sources: resolving through the default options would date the
			// workspace's copy of a file a parent-only listing never saw.
			for (const call of seen) {
				const options = call.options as {
					workspace?: boolean;
					hoi4?: boolean;
					parentModUris?: vscode.Uri[];
				};
				assert.strictEqual(options.workspace, false);
				assert.strictEqual(options.hoi4, false);
				assert.deepStrictEqual(options.parentModUris, parentModUris);
			}
			assert.deepStrictEqual(
				listing.stamps.get("common/undated.txt"),
				{
					mtime: (await fs.stat(file)).mtimeMs,
					size: (await fs.stat(file)).size,
				},
			);
			assert.strictEqual(listing.stamps.has("common/gone.txt"), false);
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});
