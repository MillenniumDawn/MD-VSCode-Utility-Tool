import * as path from "path";
import { CancellationLike, FileStamp, mapLimit, throwIfCancelled } from "./common";

/*
 * A directory walk on node's own filesystem API, for roots that are really on disk.
 *
 * Everything else in the extension lists directories through `vscode.workspace.fs`, which is the
 * right default: it is the only thing that works on the web build and over a remote workspace. It is
 * also an RPC per directory, and for anything under the HOI4 install path it is *two* -- the
 * `hoi4installpath:` FileSystemProvider lives in the extension host and answers by calling
 * `vscode.workspace.fs` again. An index build over a mod the size of Millennium Dawn walks nearly
 * four thousand files, so the difference between a syscall and a round trip is the difference
 * between a fifth of a second and minutes.
 *
 * This module is node-only. It is loaded through `require` from inside an `if (!IS_WEB_EXT)` block so
 * webpack's DefinePlugin drops the branch and never tries to resolve `node:fs/promises` for the web
 * bundle, which has no `fs` at all.
 */

const fs = require("node:fs/promises") as typeof import("node:fs/promises");

export interface NativeWalkEntry {
	/** Path relative to the walk root, `/`-separated, matching what readDirFilesRecursively returns. */
	relativePath: string;
	fsPath: string;
	/** Whole milliseconds and bytes from the same stat. */
	stamp: FileStamp;
}

export interface NativeWalkOptions {
	recursively?: boolean;
	maxDepth?: number;
	token?: CancellationLike;
	/** Where a skipped directory below the root is reported. It does not fail the walk. */
	onWarning?: (message: string) => void;
}

/**
 * Deeper than any real HOI4 or mod tree comes close to -- the deepest vanilla path is about six --
 * and shallow enough that a tree which somehow escapes the cycle guard still terminates.
 */
const MAX_WALK_DEPTH = 32;

/**
 * Pure syscalls on libuv's threadpool, so past a small multiple of the pool size more concurrency
 * only lengthens the queue. The same 32 getFileMtimes uses for the entries this walk could not
 * date, so it is not a step change in how hard the disk is being asked to work.
 */
const STAT_CONCURRENCY = 32;

/**
 * How many sibling directories are resolved and descended at once. Every directory used to wait for
 * the whole subtree of the sibling listed before it, so a walk was one realpath and one readdir at a
 * time however wide the tree. The limit is per parent, not per walk: a tree eight wide at every level
 * can have more than eight readdirs queued, which the threadpool serialises anyway.
 */
const DIR_CONCURRENCY = 8;

interface WalkDirectory {
	fsPath: string;
	prefix: string;
	files: FoundFile[];
	subdirectories: string[];
	children: WalkDirectory[];
}

interface WalkListing {
	files: FoundFile[];
	subdirectories: string[];
}

/**
 * Every file under `rootFsPath`, with its mtime, from one traversal. `readdir` cannot report mtimes,
 * so this is one `readdir` per directory plus one `stat` per file -- what it removes is the *second*
 * pass that resolved every listed name back to a path and stat'd it again.
 *
 * Throws if `rootFsPath` is not a readable directory, which is how the caller learns to fall back to
 * `vscode.workspace.fs` for a path that is not really on disk. Throws `CancelledError` if the token
 * is cancelled: a partial listing is worse than none, because whoever asked would write it to a cache
 * manifest and record every file it never reached as deleted.
 */
export async function walkFilesWithMtime(
	rootFsPath: string,
	options?: NativeWalkOptions,
): Promise<NativeWalkEntry[]> {
	const recursively = options?.recursively ?? false;
	const maxDepth = options?.maxDepth ?? MAX_WALK_DEPTH;
	const token = options?.token;
	const warn = options?.onWarning;

	const visitedDirectories = new Set<string>();
	let warnedAboutDepth = false;
	let warnedAboutVisited = false;

	throwIfCancelled(token);
	// Not swallowed, unlike the guard on every directory below it: a root that is not on disk is the
	// signal the caller needs, not an empty folder.
	visitedDirectories.add(normalizeRealPath(await fs.realpath(rootFsPath)));

	const root: WalkDirectory = {
		fsPath: rootFsPath,
		prefix: "",
		files: [],
		subdirectories: [],
		children: [],
	};

	// Directory discovery is breadth-first: every directory at one depth is read and its children
	// resolved concurrently, then their claims are made in the deterministic order parents were
	// claimed before them and siblings were listed. Two different parents that link to the same
	// folder therefore name the same winner and the same skipped path whichever realpath answers
	// first. The tree is flattened depth-first below, so the file order matches a serial walk.
	let frontier: WalkDirectory[] = [root];
	let depth = 0;
	while (frontier.length > 0) {
		throwIfCancelled(token);
		const listings = await mapLimit(frontier, DIR_CONCURRENCY, async (dir): Promise<WalkListing> => {
			throwIfCancelled(token);

			let dirents;
			try {
				dirents = await fs.readdir(dir.fsPath, { withFileTypes: true });
			} catch (e) {
				// An unreadable root is not an empty folder, so the caller has to hear about it.
				if (depth === 0) {
					throw e;
				}
				warn?.(`Failed to read directory ${dir.fsPath}: ${e}`);
				return { files: [], subdirectories: [] };
			}

			const files: FoundFile[] = [];
			const subdirectories: string[] = [];
			for (const dirent of dirents) {
				const childFsPath = path.join(dir.fsPath, dirent.name);
				let isDirectory = dirent.isDirectory();
				let isFile = dirent.isFile();

				if (dirent.isSymbolicLink()) {
					// A Dirent describes the link, not what it points at, so a symlinked file answers false
					// to both isFile() and isDirectory(). Follow the target; the cycle guard below is what
					// makes that safe. The workspace.fs fallback follows File|SymbolicLink the same way.
					const target = await statOrUndefined(childFsPath);
					if (target === undefined) {
						continue; // broken link
					}
					isDirectory = target.isDirectory();
					isFile = target.isFile();
				}

				if (isFile) {
					files.push({
						relativePath: dir.prefix + dirent.name,
						fsPath: childFsPath,
					});
				} else if (isDirectory && recursively) {
					subdirectories.push(dirent.name);
				}
			}
			return { files, subdirectories };
		});

		const nextFrontier: WalkDirectory[] = [];
		for (let i = 0; i < frontier.length; i++) {
			const dir = frontier[i]!;
			const listing = listings[i]!;
			dir.files = listing.files;
			dir.subdirectories = listing.subdirectories;
		}

		if (recursively && frontier.some((dir) => dir.subdirectories.length > 0)) {
			if (depth + 1 > maxDepth) {
				if (!warnedAboutDepth) {
					warnedAboutDepth = true;
					const stoppedAt = frontier.find((dir) => dir.subdirectories.length > 0)!;
					warn?.(
						`Directory walk stopped at depth ${maxDepth} in ${stoppedAt.fsPath}; anything below it is not indexed.`,
					);
				}
			} else {
				const candidates: { parent: WalkDirectory; name: string; fsPath: string }[] = [];
				for (const dir of frontier) {
					for (const name of dir.subdirectories) {
						candidates.push({ parent: dir, name, fsPath: path.join(dir.fsPath, name) });
					}
				}

				throwIfCancelled(token);
				const realPaths = await mapLimit(candidates, DIR_CONCURRENCY, (candidate) => {
					// Checked per directory, so a wide folder that is part-way through resolving stops here
					// rather than after every one of its siblings has been read.
					throwIfCancelled(token);
					return realPathOrUndefined(candidate.fsPath);
				});

				// Claimed synchronously, in parent and then listing order, before any of those subtrees is
				// read: with an await between the has/add pair two folders resolving to the same real path
				// could both pass.
				for (let i = 0; i < candidates.length; i++) {
					const realPath = realPaths[i];
					if (realPath === undefined) {
						continue; // broken link, or a folder we may not open
					}
					const candidate = candidates[i]!;
					if (visitedDirectories.has(realPath)) {
						if (!warnedAboutVisited) {
							warnedAboutVisited = true;
							warn?.(
								`Directory walk skipped ${candidate.fsPath}: it resolves to ${realPath}, which it has already walked.`,
							);
						}
						continue;
					}
					visitedDirectories.add(realPath);
					const child: WalkDirectory = {
						fsPath: candidate.fsPath,
						prefix: candidate.parent.prefix + candidate.name + "/",
						files: [],
						subdirectories: [],
						children: [],
					};
					candidate.parent.children.push(child);
					nextFrontier.push(child);
				}
			}
		}

		frontier = nextFrontier;
		depth++;
	}

	const found: FoundFile[] = [];
	const collectFiles = (dir: WalkDirectory): void => {
		for (const file of dir.files) {
			found.push(file);
		}
		for (const child of dir.children) {
			collectFiles(child);
		}
	};
	collectFiles(root);

	const entries = await mapLimit(found, STAT_CONCURRENCY, async (file) => {
		throwIfCancelled(token);
		try {
			const stat = await fs.stat(file.fsPath);
			return {
				relativePath: file.relativePath,
				fsPath: file.fsPath,
				// mtime.getTime(), never mtimeMs. vscode's FileStat.mtime is a whole number of
				// milliseconds and staleness is decided with !==, so the sub-millisecond fraction
				// mtimeMs carries on some platforms would make every file look changed the first time
				// a cache written from one source was read against the other.
				stamp: { mtime: stat.mtime.getTime(), size: stat.size },
			};
		} catch {
			// Deleted or locked between the listing and the stat. Leaving it out is what getFileMtimes
			// does with a file it cannot stat, and callers already read an absent mtime as "gone".
			return null;
		}
	});

	return entries.filter((entry): entry is NativeWalkEntry => entry !== null);
}

interface FoundFile {
	relativePath: string;
	fsPath: string;
}

// Not pathIdentity: a backslash in a real path off Windows is part of a folder's name.
function normalizeRealPath(realPath: string): string {
	// realpath canonicalises the casing of the segments it resolves, but not the drive letter, which
	// varies with how the path was typed into the setting.
	return process.platform === "win32" ? realPath.toLowerCase() : realPath;
}

async function realPathOrUndefined(fsPath: string): Promise<string | undefined> {
	try {
		return normalizeRealPath(await fs.realpath(fsPath));
	} catch {
		// A broken junction or a folder we may not open. Undefined means "do not descend".
		return undefined;
	}
}

async function statOrUndefined(
	fsPath: string,
): Promise<import("node:fs").Stats | undefined> {
	try {
		return await fs.stat(fsPath);
	} catch {
		return undefined;
	}
}
