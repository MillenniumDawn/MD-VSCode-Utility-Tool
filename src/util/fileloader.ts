import type * as vscode from "vscode";
import * as path from "path";
import { PromiseCache } from "./cache";
import { host } from "./host";
import { isSamePath } from "./nodecommon";
import {
	getLastModifiedAsync,
	readDirFiles,
	isFile,
	isDirectory,
	readFile,
	readDir,
	isSameUri,
	filePathIdentity,
	ensureFileScheme,
	readDirFilesRecursively,
	getConfiguration,
	getDocumentByUri,
	isFileScheme,
} from "./vsccommon";
import {
	parseHoi4File,
	resolveScriptVariables,
	Node,
	ParseOptions,
} from "../hoiformat/hoiparser";
import { localize } from "./i18n";
import { convertNodeToJson, Enum, SchemaDef, HOIPartial } from "../hoiformat/schema";
import { error } from "./debug";
import { getSelectedModFileUri, updateSelectedModFileStatus } from "./modfile";
import {
	UserError,
	memoizeWithTtl,
	CancelledError,
	throwIfCancelled,
	forceError,
	mapLimit,
} from "./common";
import { Logger } from "./logger";
import { getInstallPathUri } from "./installpath";
import { getParentModUris } from "./parentmods";
import { appendEntriesWithErrorLogging } from "./promiseUtils";
import type { ZipIndex } from "./nativezip";
import { Hoi4FsSchema } from "../constants";
import trimStart from "lodash/trimStart";

const dlcRootFolders = ["dlc", "integrated_dlc"];

/** Which of the mod / parent mod / HOI4 / DLC sources a lookup looks in. */
export interface FileSourceOptions {
	mod?: boolean;
	hoi4?: boolean;
	/**
	 * The opened workspace folders, searched first. Part of the `mod` half: `mod: false` skips them
	 * too. Default true. `{ workspace: false, hoi4: false }` is how an index reads the parent mods on
	 * their own, into a half of their own, so that a key both define resolves to the workspace's copy
	 * by construction rather than by whichever file happened to parse last.
	 */
	workspace?: boolean;
	/**
	 * The mods this workspace extends (`parentModPaths`), searched after the workspace folders.
	 * Part of the `mod` half: `mod: false` skips them too. Default true.
	 */
	parent?: boolean;
	/** When set, restricts the parent source to these URIs instead of the configured parent list. */
	parentModUris?: readonly vscode.Uri[];
}

/** Which of the mod / parent mod / HOI4 / DLC sources a listing looks in, and how deep. */
export interface ListFilesOptions extends FileSourceOptions {
	recursively?: boolean;
}

const dlcZipPathsCache = new PromiseCache({
	factory: getDlcZipPaths,
	life: 10 * 60 * 1000,
});

const dlcPathsCache = new PromiseCache({
	factory: getDlcPaths,
	life: 10 * 60 * 1000,
});

interface DlcZipFile {
	relativePath: string;
	entryName: string;
}

// Cached DLC zip that retains only a lightweight index (entryName -> isDirectory, directory ->
// its file basenames, directory -> the files in its subtree), never the zip buffer or an open
// handle. Reads go straight to the entry's bytes through the ZipIndex, which seeks to them rather
// than re-reading the archive.
export class DlcZip {
	private readonly nameIndex = new Map<string, { isDirectory: boolean }>();
	private readonly dirIndex = new Map<string, DlcZipFile[]>();
	/**
	 * Every directory the archive holds -- an explicit trailing-slash entry or a folder implied by
	 * the files beneath it -- keyed the way dirIndex keys, mapping to each file in its subtree as
	 * its path relative to that directory. hasDirectory answers from the keys; a recursive listDir
	 * from the values.
	 */
	private readonly subtreeIndex = new Map<string, DlcZipFile[]>();

	constructor(private readonly zipIndex: ZipIndex) {
		const archiveRoot = path.resolve(".");
		for (const entry of zipIndex.entries) {
			this.nameIndex.set(entry.name, { isDirectory: entry.isDirectory });
			const name = entry.name.replace(/^[\\/]/, "");
			if (entry.isDirectory) {
				this.markDirectoryTree(path.resolve(name), archiveRoot);
				continue;
			}
			const dir = path.resolve(path.dirname(name)).toLowerCase();
			const file = { relativePath: path.basename(name), entryName: entry.name };
			const files = this.dirIndex.get(dir);
			if (files) {
				files.push(file);
			} else {
				this.dirIndex.set(dir, [file]);
			}
			this.recordFileTree(path.resolve(name), archiveRoot, entry.name);
		}
	}

	/** Marks `dir` and every folder above it, up to the archive root, as held by this archive. */
	private markDirectoryTree(dir: string, archiveRoot: string): void {
		for (;;) {
			const key = dir.toLowerCase();
			if (!this.subtreeIndex.has(key)) {
				this.subtreeIndex.set(key, []);
			}
			if (dir === archiveRoot) {
				return;
			}
			const parent = path.dirname(dir);
			if (parent === dir) {
				return;
			}
			dir = parent;
		}
	}

	/** Records `file` in its own directory and every folder above it, each as its path relative to that folder. */
	private recordFileTree(file: string, archiveRoot: string, entryName: string): void {
		let dir = path.dirname(file);
		for (;;) {
			const key = dir.toLowerCase();
			const relative = path.relative(dir, file).split(path.sep).join("/");
			const files = this.subtreeIndex.get(key);
			const entry = { relativePath: relative, entryName };
			if (files) {
				files.push(entry);
			} else {
				this.subtreeIndex.set(key, [entry]);
			}
			if (dir === archiveRoot) {
				return;
			}
			const parent = path.dirname(dir);
			if (parent === dir) {
				return;
			}
			dir = parent;
		}
	}

	getEntry(name: string): { isDirectory: boolean } | null {
		return this.nameIndex.get(name) ?? null;
	}

	// Files directly under relativePath as basenames, or -- when `recursively` -- every file beneath
	// it as its path relative to relativePath, the depth the directory sources list. Matched the
	// same way the old getEntries loop did: leading slash/backslash stripped, path.resolve +
	// lowercase compare.
	listDir(relativePath: string, recursively: boolean = false): string[] {
		return this.listEntries(relativePath, recursively).map((entry) => entry.relativePath);
	}

	listEntries(relativePath: string, recursively: boolean = false): DlcZipFile[] {
		const key = path.resolve(relativePath).toLowerCase();
		return (
			(recursively ? this.subtreeIndex.get(key) : this.dirIndex.get(key)) ??
			[]
		);
	}

	/** Whether the archive holds this folder: an explicit entry for it, or files beneath it. */
	hasDirectory(relativePath: string): boolean {
		return this.subtreeIndex.has(path.resolve(relativePath).toLowerCase());
	}

	// One entry's data, read out of the archive without touching the rest of it. Null when the
	// archive holds no such entry; anything else that goes wrong throws rather than resolving with a
	// buffer the caller would mistake for the file.
	readEntryData(name: string): Promise<Buffer | null> {
		return this.zipIndex.readEntry(name);
	}
}

/**
 * The node-only directory walk, or null on the web build, where callers take the
 * `vscode.workspace.fs` path instead. The require sits inside the `!IS_WEB_EXT` branch so webpack's
 * DefinePlugin drops it and never tries to resolve `node:fs/promises` for a bundle that has no `fs`.
 */
let nativeWalk: typeof import("./nativewalk") | null = null;

if (!IS_WEB_EXT) {
	nativeWalk = require("./nativewalk") as typeof import("./nativewalk");
}

let dlcZipCache: PromiseCache<DlcZip> | null = null;

if (!IS_WEB_EXT) {
	// The zip reader requires fs, which doesn't work on web.
	async function getDlcZip(dlcZipUri: string): Promise<DlcZip> {
		const uri = host().Uri.parse(dlcZipUri);
		let fsPath: string;
		if (uri.scheme === Hoi4FsSchema) {
			// Resolve through the shared install path so this gets the same normalization (and
			// cache) as every hoi4installpath: lookup; the zip reader needs a real fs path.
			const installPath = getInstallPathUri();
			ensureFileScheme(installPath);
			fsPath = path.join(installPath.fsPath, trimStart(uri.path, "/"));
		} else {
			ensureFileScheme(uri);
			fsPath = uri.fsPath;
		}

		const nativeZip = require("./nativezip") as typeof import("./nativezip");
		return new DlcZip(await nativeZip.openZipIndex(fsPath));
	}

	dlcZipCache = new PromiseCache({
		factory: getDlcZip,
		expireWhenChange: (key) => lastModifiedOrUndefined(host().Uri.parse(key)),
		life: 10 * 60 * 1000,
		// The default of 200ms re-stats every archive on nearly every lookup, and a stat through
		// hoi4installpath: is two round trips. A DLC archive changes when the game updates, not
		// between two lookups in the same listing.
		nonExpireLife: 30 * 1000,
		maxSize: 64,
	});
}

// Small bounded cache of read file contents, keyed by resolved path. Avoids re-reading the same
// mod/HOI4 files on every preview render. Opened/dirty documents bypass this cache (see
// readFileFromPath) so edits show up immediately. The cached Buffer is shared across all callers
// of a given path; treat it as read-only and never mutate it in place.
const fileContentCache = new PromiseCache<[Buffer, vscode.Uri]>({
	factory: (key) => readFileFromPathImpl(host().Uri.parse(key)),
	expireWhenChange: (key) => expiryToken(host().Uri.parse(key)),
	life: 60 * 1000,
	maxSize: 100,
	maxBytes: 32 * 1024 * 1024,
	weigher: ([buffer]) => buffer.length,
});

export async function clearDlcZipCache() {
	dlcPathsCache.clear();
	dlcZipPathsCache.clear();
	dlcZipCache?.clear();
	fileContentCache.clear();
	fileListCache.clear();
	getFilePathMemo.clear();
	parseCache.clear();
}

/**
 * Only the workspace folders: a file that exists just in a parent mod is not "in the mod", so
 * the preview opener copies it into the workspace instead of opening the parent's copy.
 */
export function getFilePathFromMod(
	relativePath: string,
): Promise<vscode.Uri | undefined> {
	return getFilePathFromModOrHOI4(relativePath, { hoi4: false, parent: false });
}

function parseJsonTuple(key: string): unknown[] | undefined {
	try {
		const parsed = JSON.parse(key);
		return Array.isArray(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function isBooleanOrNull(value: unknown): value is boolean | null {
	return value === null || typeof value === "boolean";
}

function isCacheOptionsObject(value: unknown): value is ListFilesOptions {
	if (value === null || typeof value !== "object") {
		return false;
	}
	if (Array.isArray(value)) {
		return false;
	}

	const options = value as Record<keyof ListFilesOptions, unknown>;
	for (const field of [
		"mod",
		"hoi4",
		"workspace",
		"parent",
		"recursively",
	] as const) {
		if (options[field] !== undefined && typeof options[field] !== "boolean") {
			return false;
		}
	}
	if (
		options.parentModUris !== undefined &&
		(!Array.isArray(options.parentModUris) ||
			options.parentModUris.some(
				(uri) =>
					uri === null || (typeof uri !== "object" && typeof uri !== "string"),
			))
	) {
		return false;
	}
	return true;
}

function parseFilePathCacheKey(
	key: string,
):
	| [
			string,
			boolean | null,
			boolean | null,
			boolean | null,
			boolean | null,
			string[] | null,
	  ]
	| undefined {
	const parsed = parseJsonTuple(key);
	if (
		!parsed ||
		(parsed.length !== 5 && parsed.length !== 6) ||
		typeof parsed[0] !== "string" ||
		!isBooleanOrNull(parsed[1]) ||
		!isBooleanOrNull(parsed[2]) ||
		!isBooleanOrNull(parsed[3]) ||
		!isBooleanOrNull(parsed[4]) ||
		(parsed.length === 6 &&
			parsed[5] !== null &&
			(!Array.isArray(parsed[5]) ||
				parsed[5].some((uri) => typeof uri !== "string")))
	) {
		return undefined;
	}

	return [
		parsed[0],
		parsed[1],
		parsed[2],
		parsed[3],
		parsed[4],
		(parsed.length === 6 ? parsed[5] : null) as string[] | null,
	];
}

function parseParseCacheKey(
	key: string,
): [string, ParseOptions | null, boolean] | undefined {
	const parsed = parseJsonTuple(key);
	if (
		!parsed ||
		parsed.length !== 3 ||
		typeof parsed[0] !== "string" ||
		(parsed[1] !== null && typeof parsed[1] !== "object") ||
		typeof parsed[2] !== "boolean"
	) {
		return undefined;
	}

	return [parsed[0], parsed[1], parsed[2]];
}

function parseListCacheKey(
	key: string,
): [string, ListFilesOptions | null] | undefined {
	const parsed = parseJsonTuple(key);
	if (
		!parsed ||
		parsed.length !== 2 ||
		typeof parsed[0] !== "string" ||
		(parsed[1] !== null && !isCacheOptionsObject(parsed[1]))
	) {
		return undefined;
	}

	return [parsed[0], parsed[1] ?? null];
}

// Every icon lookup and every expiry-token check resolves a path through here, doing several
// fs.stats each; a single render does this hundreds of times over the same paths. Collapse the
// repeats to one resolution per path/options within the 500ms window getLastModifiedMemo
// uses. Keyed only on the mod/hoi4/workspace/parent fields the resolver reads, so unrelated option
// fields and key order don't split the cache. Cleared by clearDlcZipCache on folder/config change.
const getFilePathMemo = memoizeWithTtl(
	(key: string): Promise<vscode.Uri | undefined> => {
		const parsed = parseFilePathCacheKey(key);
		if (!parsed) {
			return Promise.resolve(undefined);
		}
		return getFilePathFromModOrHOI4Impl(parsed[0], {
			mod: parsed[1] ?? undefined,
			hoi4: parsed[2] ?? undefined,
			workspace: parsed[3] ?? undefined,
			parent: parsed[4] ?? undefined,
			parentModUris: parsed[5]?.map((uri) => host().Uri.parse(uri)),
		});
	},
	{ ttl: 500, maxSize: 1000 },
);

/**
 * Whether a normalized mod-relative path points outside the folder it is relative to. Such a path
 * names a file inside the mod or the game install and nothing else, but it arrives verbatim from a
 * webview message, off a `file=` attribute the mod's own data wrote, and `vscode.Uri.joinPath`
 * resolves `..` -- so without this an `../../..` planted in a mod file resolves above the workspace
 * folder and gets opened or read. A leading slash covers UNC too, because the normalization has
 * already collapsed `//server/share` to `/server/share`.
 */
function escapesRelativeRoot(normalizedPath: string): boolean {
	return (
		normalizedPath.startsWith("/") ||
		/^[a-zA-Z]:/.test(normalizedPath) ||
		normalizedPath.split("/").includes("..")
	);
}

export function getFilePathFromModOrHOI4(
	relativePath: string,
	options?: FileSourceOptions,
): Promise<vscode.Uri | undefined> {
	const normalizedPath = relativePath.replace(/\/\/+|\\+/g, "/");
	// Rejected before the memo so an escaping path never occupies one of its slots.
	if (escapesRelativeRoot(normalizedPath)) {
		return Promise.resolve(undefined);
	}
	return getFilePathMemo(
		JSON.stringify([
			normalizedPath,
			options?.mod ?? null,
			options?.hoi4 ?? null,
			options?.workspace ?? null,
			options?.parent ?? null,
			options?.parentModUris?.map((uri) => uri.toString()) ?? null,
		]),
	);
}

async function getFilePathFromModOrHOI4Impl(
	relativePath: string,
	options?: FileSourceOptions,
): Promise<vscode.Uri | undefined> {
	relativePath = relativePath.replace(/\/\/+|\\+/g, "/");
	if (escapesRelativeRoot(relativePath)) {
		return undefined;
	}
	let absolutePath: vscode.Uri | undefined = undefined;

	if (options?.mod !== false) {
		// Find in opened workspace folders
		if (options?.workspace !== false) {
			for (const folder of host().workspace.workspaceFolders ?? []) {
				const findPath = host().Uri.joinPath(folder.uri, relativePath);
				if (await isFile(findPath)) {
					absolutePath = findPath;
					break;
				}
			}

			if (absolutePath !== undefined) {
				// Opened document
				const document = host().workspace.textDocuments.find((d) =>
					isSameUri(d.uri, absolutePath!),
				);
				if (document) {
					return document.uri.with({ fragment: ":opened" });
				}
			}
		}

		if (absolutePath !== undefined) {
			return absolutePath;
		}

		// Then the mods this one extends, in setting order. Before the replace_path check: that
		// blocks vanilla only, a submod's replace_path never hides its parent's files.
		if (options?.parent !== false) {
			for (const parent of options?.parentModUris ?? getParentModUris()) {
				const findPath = host().Uri.joinPath(parent, relativePath);
				if (await isFile(findPath)) {
					return findPath;
				}
			}
		}

		const replacePaths = await getReplacePaths();
		if (replacePaths) {
			const relativePathDir = path.dirname(relativePath);
			for (const replacePath of replacePaths) {
				if (isSamePath(relativePathDir, replacePath)) {
					return absolutePath;
				}
			}
		}
	}

	if (options?.hoi4 === false) {
		return absolutePath;
	}

	// Find in HOI4 install path
	const installPath = host().Uri.parse(Hoi4FsSchema + ":/");
	if (!absolutePath) {
		const findPath = host().Uri.joinPath(installPath, relativePath);
		if (await isFile(findPath)) {
			absolutePath = findPath;
		}
	}

	// Find in HOI4 DLCs
	const conf = getConfiguration();
	if (!absolutePath && conf.loadDlcContents) {
		const dlcs = await dlcZipPathsCache.get(installPath.toString());
		if (dlcs !== null && dlcZipCache !== null) {
			const dlcZips = await openDlcZips(dlcs);
			for (let i = 0; i < dlcs.length; i++) {
				if (dlcZips[i]?.getEntry(relativePath)) {
					return dlcs[i]!.with({ fragment: relativePath });
				}
			}
		}

		const dlcFolders = await dlcPathsCache.get(installPath.toString());
		if (dlcFolders !== null) {
			const found = await probeDlcFolders(dlcFolders, relativePath, isFile);
			const first = found.find((uri) => uri !== null);
			if (first) {
				return first;
			}
		}
	}

	return absolutePath;
}

/**
 * Opens (or fetches from the cache) every DLC archive at once rather than one after another.
 * The DLC precedence is decided by whoever scans the result, in `dlcs` order; this only makes the
 * waiting happen together. Each archive is opened at most once per session either way, so a scan
 * that used to stop at the first hit opens nothing it would not have opened on the next lookup.
 */
function openDlcZips(dlcs: vscode.Uri[]): Promise<(DlcZip | undefined)[]> {
	const cache = dlcZipCache!;
	// Keep each archive in its own slot so a failed open cannot drop vanilla or shift the next URI.
	return Promise.all(dlcs.map((dlc) => cache.get(dlc.toString()).catch((cause: unknown) => {
		Logger.warn(`Cannot open DLC archive ${dlc}: ${cause}`);
		return undefined;
	})));
}

/**
 * Whether `relativePath` exists under each DLC folder, probed several at a time and returned in
 * `dlcFolders` order so the caller still takes the first match.
 */
function probeDlcFolders(
	dlcFolders: vscode.Uri[],
	relativePath: string,
	exists: (uri: vscode.Uri) => Promise<boolean>,
): Promise<(vscode.Uri | null)[]> {
	return mapLimit(dlcFolders, DLC_PROBE_CONCURRENCY, async (dlc) => {
		const findPath = host().Uri.joinPath(dlc, relativePath);
		return (await exists(findPath)) ? findPath : null;
	});
}

const DLC_PROBE_CONCURRENCY = 8;

function isHoiFileOpened(path: vscode.Uri): boolean {
	return path.fragment === ":opened";
}

export function getHoiOpenedFileOriginalUri(path: vscode.Uri): vscode.Uri {
	return path.with({ fragment: "" });
}

function isHoiFileFromDlc(path: vscode.Uri): boolean {
	return path.fragment !== "" && path.path.endsWith(".zip");
}

function getHoiDlcFileOriginalUri(path: vscode.Uri): {
	uri: vscode.Uri;
	entryPath: string;
} {
	return { uri: path.with({ fragment: "" }), entryPath: path.fragment };
}

export async function hoiFileExpiryToken(
	relativePath: string,
): Promise<string> {
	return await expiryToken(await getFilePathFromModOrHOI4(relativePath));
}

/**
 * One token for the whole set of files a cached value was built by reading. It moves when any of
 * them moves and -- because every part carries its own path -- when the set itself changes.
 *
 * A file deleted since the load that recorded it makes its resolve or stat throw. That is a change,
 * not a failure, so it becomes a part of the token instead of an exception thrown out of a cache's
 * expiry check.
 */
export async function hoiFilesExpiryToken(
	relativePaths: string[],
): Promise<string> {
	return (
		await Promise.all(
			relativePaths.map((path) =>
				hoiFileExpiryToken(path).catch(() => `${path}@gone`),
			),
		)
	).join("|");
}

// Short-TTL memo over the filesystem stat used to build a file's on-disk expiry token. A single
// preview render can resolve hundreds of icons, each re-checking its mtime; within EXPIRY_STAT_TTL
// the memoized mtime is reused to one per file. Opened/dirty documents never reach this memo (they
// take the Date.now() branch in expiryToken), so it can never make an edited document look unchanged.
const EXPIRY_STAT_TTL = 500;
const getLastModifiedMemo = memoizeWithTtl(
	(key: string) => getLastModifiedAsync(host().Uri.parse(key)),
	{ ttl: EXPIRY_STAT_TTL },
);

export async function expiryToken(
	realPath: vscode.Uri | undefined,
): Promise<string> {
	if (!realPath) {
		return "";
	}

	if (isHoiFileOpened(realPath)) {
		// Opened/dirty documents must always look fresh: return a token that changes every call so
		// the content cache never serves stale editor text. This branch bypasses the stat memo.
		return realPath.toString() + "@" + Date.now();
	} else if (isHoiFileFromDlc(realPath)) {
		return (
			realPath.with({ fragment: "" }).toString() +
			"@" +
			(await getLastModifiedMemo(realPath.toString()))
		);
	}

	return (
		realPath.toString() + "@" + (await getLastModifiedMemo(realPath.toString()))
	);
}

async function readFileFromPath(
	realPath: vscode.Uri,
	relativePath?: string,
): Promise<[Buffer, vscode.Uri]> {
	try {
		// Opened/dirty documents must always reflect the live editor text, so they bypass the
		// content cache entirely. The cache's nonExpireLife window could otherwise serve stale
		// buffer for a short time after an edit. Only on-disk files (keyed by path + mtime) cache.
		if (isHoiFileOpened(realPath)) {
			return await readFileFromPathImpl(realPath, relativePath);
		}
		return await fileContentCache.get(realPath.toString());
	} catch (e) {
		if (relativePath !== undefined && e instanceof UserError) {
			throw new UserError("Can't find file " + relativePath, { cause: e });
		}
		throw e;
	}
}

async function readFileFromPathImpl(
	realPath: vscode.Uri,
	relativePath?: string,
): Promise<[Buffer, vscode.Uri]> {
	if (isHoiFileOpened(realPath)) {
		const realPathWithoutOpenMark = getHoiOpenedFileOriginalUri(realPath);
		const document = getDocumentByUri(realPathWithoutOpenMark);
		if (document) {
			return [Buffer.from(document.getText()), realPath];
		}

		realPath = realPathWithoutOpenMark;
	} else if (realPath.fragment !== "" && realPath.path.endsWith(".zip")) {
		if (dlcZipCache !== null) {
			const { uri: dlc, entryPath: filePath } =
				getHoiDlcFileOriginalUri(realPath);

			const dlcZip = await dlcZipCache.get(dlc.toString());
			const data = await dlcZip.readEntryData(filePath);
			if (data !== null) {
				return [data, realPath];
			}
		}

		throw new UserError("Can't find file " + relativePath);
	}

	return [await readFile(realPath), realPath];
}

export async function readFileFromModOrHOI4(
	relativePath: string,
	options?: FileSourceOptions,
	/**
	 * A path a listing already resolved, for callers that have one. Skips getFilePathFromModOrHOI4,
	 * which during an index build is a stat of the install path plus one of every DLC folder, per
	 * file, through a filesystem provider that answers by calling vscode.workspace.fs again. A file
	 * open in an editor is still read from the live document, so a dirty buffer indexes what its
	 * reader can see.
	 */
	resolvedUri?: vscode.Uri,
): Promise<[Buffer, vscode.Uri]> {
	if (resolvedUri !== undefined) {
		return await readResolvedFile(resolvedUri, relativePath);
	}

	const realPath = await getFilePathFromModOrHOI4(relativePath, options);

	if (!realPath) {
		throw new UserError("Can't find file " + relativePath);
	}

	return await readFileFromPath(realPath, relativePath);
}

/**
 * Reads straight through, bypassing fileContentCache. Whoever passes a resolved path is walking a
 * list of thousands of files and reading each of them once, so the cache would never be hit, its
 * expiry check would cost another stat per file, and the entries it evicted would be the ones a
 * preview actually re-reads.
 */
async function readResolvedFile(
	resolvedUri: vscode.Uri,
	relativePath: string,
): Promise<[Buffer, vscode.Uri]> {
	try {
		return await readFileFromPathImpl(
			openedDocumentUriFor(resolvedUri) ?? resolvedUri,
			relativePath,
		);
	} catch (e) {
		if (e instanceof UserError) {
			throw new UserError("Can't find file " + relativePath, { cause: e });
		}
		throw e;
	}
}

/**
 * The `:opened` form of `uri` when an editor holds that file, otherwise undefined. Backed by a map of
 * the open documents rebuilt at most every EXPIRY_STAT_TTL, because the scan
 * getFilePathFromModOrHOI4 does is fine a few hundred times a render and not fine several thousand
 * times a build. Both directions of staleness inside that window are harmless: a document that has
 * since closed falls back to disk inside readFileFromPathImpl, and one that has since opened is read
 * from disk, which is the same window getFilePathMemo has always had.
 */
let openedDocuments:
	| { at: number; byPath: Map<string, vscode.Uri> }
	| undefined;

function openedDocumentUriFor(uri: vscode.Uri): vscode.Uri | undefined {
	if (!isFileScheme(uri) || host().workspace.textDocuments.length === 0) {
		return undefined;
	}

	const now = Date.now();
	if (
		openedDocuments === undefined ||
		now - openedDocuments.at >= EXPIRY_STAT_TTL
	) {
		const byPath = new Map<string, vscode.Uri>();
		for (const document of host().workspace.textDocuments) {
			if (isFileScheme(document.uri)) {
				byPath.set(filePathIdentity(document.uri.fsPath), document.uri);
			}
		}
		openedDocuments = { at: now, byPath };
	}

	return openedDocuments.byPath
		.get(filePathIdentity(uri.fsPath))
		?.with({ fragment: ":opened" });
}

export async function readFileFromModOrHOI4AsJson<T>(
	relativePath: string,
	schema: SchemaDef<T>,
): Promise<HOIPartial<T>> {
	const realPath = await getFilePathFromModOrHOI4(relativePath);
	if (!realPath) {
		throw new UserError("Can't find file " + relativePath);
	}

	const [buffer, resolvedPath] = await readFileFromPathImpl(
		realPath,
		relativePath,
	);
	const nodes = parseHoi4File(
		buffer.toString(),
		localize("infile", "In file {0}:\n", resolvedPath),
	);
	return convertNodeToJson<T>(nodes, schema);
}

// Buffers are cached (fileContentCache), but every call site re-tokenizes them into a Node tree.
// This caches the parsed tree so unchanged files aren't re-parsed on every render. The returned Node
// is shared and must be treated as read-only: consumers like convertNodeToJson/getSpriteTypes only
// read it. resolveScriptVariables rewrites node.value in place, so the resolved variant parses a
// fresh tree in the factory under its own key and never touches a plain entry. Keyed by relativePath
// + parse options + resolve flag; opened/dirty documents bypass this cache (see
// parseHoi4FileCachedImpl). Node trees run ~5-10x the file size, so this is bounded by entry count.
// Sized for the files a preview reads by name, not for a walk: the interface-tree scans
// (guiwindowindex, imagecache) keep name-only caches of their own and must not be routed through
// this one, or a scan of several hundred files evicts everything the preview itself parsed.
const parseCache = new PromiseCache<Node>({
	factory: parseHoi4FileForCache,
	expireWhenChange: (key) => {
		const parsed = parseParseCacheKey(key);
		if (!parsed) {
			return "";
		}
		return hoiFileExpiryToken(parsed[0]);
	},
	life: 60 * 1000,
	maxSize: 64,
});

async function parseHoi4FileForCache(key: string): Promise<Node> {
	const parsed = parseParseCacheKey(key);
	if (!parsed) {
		throw new Error(`Cannot parse cache key: ${key}`);
	}
	const [buffer, realPath] = await readFileFromModOrHOI4(parsed[0]);
	return parseHoi4Buffer(buffer, realPath, parsed[1] ?? undefined, parsed[2]);
}

function parseHoi4Buffer(
	buffer: Buffer,
	realPath: vscode.Uri,
	options: ParseOptions | undefined,
	resolve: boolean,
): Node {
	const node = parseHoi4File(
		buffer.toString().replace(/^\uFEFF/, ""),
		localize("infile", "In file {0}:\n", realPath),
		options,
	);
	return resolve ? resolveScriptVariables(node) : node;
}

// Returns the shared, read-only parsed tree for a file. Opened/dirty documents bypass the cache and
// parse the live editor text directly (mirrors readFileFromPath), so per-keystroke edits never churn
// or stale it.
export function parseHoi4FileCached(
	relativePath: string,
	options?: ParseOptions,
): Promise<Node> {
	return parseHoi4FileCachedImpl(relativePath, options, false);
}

// Like parseHoi4FileCached but resolves @script constants. resolveScriptVariables mutates its Node in
// place, so this gets its own cache entry; never hand a plain parseHoi4FileCached tree to it.
export function parseAndResolveHoi4FileCached(
	relativePath: string,
): Promise<Node> {
	return parseHoi4FileCachedImpl(relativePath, undefined, true);
}

async function parseHoi4FileCachedImpl(
	relativePath: string,
	options: ParseOptions | undefined,
	resolve: boolean,
): Promise<Node> {
	const realPath = await getFilePathFromModOrHOI4(relativePath);
	if (realPath && isHoiFileOpened(realPath)) {
		const [buffer, openedPath] = await readFileFromPath(realPath, relativePath);
		return parseHoi4Buffer(buffer, openedPath, options, resolve);
	}
	return parseCache.get(
		JSON.stringify([relativePath, options ?? null, resolve]),
	);
}

// Short-lived cache of directory listings. listFilesFromModOrHOI4 walks the workspace, the HOI4
// install and every DLC on each call, and a single preview render calls it many times in quick
// succession (e.g. the inlay scan over interface/). A small TTL collapses those repeated walks
// while staying fresh enough to pick up new files within a couple of seconds.
const fileListCache = new PromiseCache<string[]>({
	factory: (key) => {
		const parsed = parseListCacheKey(key);
		if (!parsed) {
			return Promise.resolve([]);
		}
		const options = parsed[1];
		if (options?.parentModUris) {
			return listFilesFromModOrHOI4Impl(parsed[0], {
				...options,
				parentModUris: options.parentModUris.map((uri) =>
					typeof uri === "string" ? host().Uri.parse(uri) : uri,
				),
			});
		}
		return listFilesFromModOrHOI4Impl(parsed[0], options);
	},
	life: 3 * 1000,
	maxSize: 300,
});

export function invalidateFileDiscoveryCache(): void {
	fileListCache.clear();
	getFilePathMemo.clear();
}

export function listFilesFromModOrHOI4(
	relativePath: string,
	options?: ListFilesOptions,
): Promise<string[]> {
	const cacheOptions = options?.parentModUris
		? {
				...options,
				parentModUris: options.parentModUris.map((uri) => uri.toString()),
			}
		: options;
	return fileListCache.get(
		JSON.stringify([relativePath, cacheOptions ?? null]),
	);
}

async function listFilesFromModOrHOI4Impl(
	relativePath: string,
	options?: ListFilesOptions | null,
): Promise<string[]> {
	const readFunction = options?.recursively
		? readDirFilesRecursively
		: readDirFiles;
	const result: string[] = [];

	const shouldDedupe = await visitFileSources(relativePath, options, {
		directory: (dir, listFailureMessage) =>
			appendEntriesWithErrorLogging(
				result,
				() => readFunction(dir),
				listFailureMessage,
				(message: string) => error(message),
			),
		dlcZip: async (zip, _zipUri, normalizedPath) => {
			for (const entry of zip.listDir(
				normalizedPath,
				options?.recursively ?? false,
			)) {
				result.push(entry);
			}
		},
	});

	return shouldDedupe ? [...new Set(result)] : result;
}

export interface ListFileEntriesOptions extends ListFilesOptions {
	/**
	 * Only `isCancellationRequested` is read, so a test can hand in a plain object literal -- the
	 * unit-test vscode stub has no CancellationTokenSource to build a real one from.
	 */
	token?: vscode.CancellationToken;
}

/** One file a listing found, with everything an index build needs about it, from a single pass. */
export interface ModOrHoi4FileEntry {
	/** Path relative to the folder listed -- the same string listFilesFromModOrHOI4 returns. */
	relativePath: string;
	/** Where it was found. A real `file:` path wherever one exists, so reads skip re-resolving it. */
	uri: vscode.Uri;
	/** Absent when this source cannot date the file in the same pass: the web build, or a remote install. */
	mtime: number | undefined;
}

/**
 * Like listFilesFromModOrHOI4, but hands back each file's URI and mtime alongside its name, gathered
 * in the same pass as the listing. The index builds use this so they never make a second pass that
 * resolves every listed name back to a path and stats it again -- which, for the vanilla half, was a
 * stat of the install path plus one of every DLC folder, per file, through a filesystem provider that
 * answers by calling `vscode.workspace.fs` a second time.
 *
 * Deliberately not served from `fileListCache`. A three-second-stale mtime is exactly the wrong thing
 * to decide cache staleness on, a CancellationToken has no business in a JSON cache key, and an index
 * asks for this once per build. The expensive shared caches behind it -- DLC discovery, replace_path,
 * the zip index -- still apply.
 */
export async function listFileEntriesFromModOrHOI4(
	relativePath: string,
	options?: ListFileEntriesOptions,
): Promise<ModOrHoi4FileEntry[]> {
	const recursively = options?.recursively ?? false;
	const token = options?.token;
	const result: ModOrHoi4FileEntry[] = [];

	throwIfCancelled(token);

	await visitFileSources(relativePath, options, {
		directory: async (dir, listFailureMessage) => {
			try {
				for (const entry of await listDirectoryEntries(dir, recursively, token)) {
					result.push(entry);
				}
			} catch (cause) {
				if (cause instanceof CancelledError) {
					throw cause;
				}
				// One unreadable folder costs that folder and nothing else, as it always has.
				error(`${listFailureMessage}: ${forceError(cause).toString()}`);
			}
		},
		dlcZip: async (zip, zipUri, normalizedPath) => {
			// One stat for the whole archive. Every entry in it is dated by the archive today anyway:
			// getFilePathFromModOrHOI4 hands back `<zipUri>#<entry>` and a stat ignores the fragment.
			// Leaving them undated would have the vanilla half call every DLC file deleted on every
			// build and re-read it forever.
			const mtime = await lastModifiedOrUndefined(zipUri);
			for (const entry of zip.listEntries(normalizedPath, recursively)) {
				result.push({
					relativePath: entry.relativePath,
					uri: zipUri.with({ fragment: entry.entryName }),
					mtime,
				});
			}
		},
	});

	return dedupeEntriesByRelativePath(result);
}

/**
 * First occurrence wins, which is what `[...new Set(...)]` does for the name-only listing and what
 * getFilePathFromModOrHOI4 does when it resolves that same name. Entries carry a resolved URI, so
 * unlike a duplicated name a duplicated entry would be an outright wrong answer about where a file is.
 */
function dedupeEntriesByRelativePath(
	entries: ModOrHoi4FileEntry[],
): ModOrHoi4FileEntry[] {
	const seen = new Set<string>();
	return entries.filter((entry) => {
		if (seen.has(entry.relativePath)) {
			return false;
		}
		seen.add(entry.relativePath);
		return true;
	});
}

async function listDirectoryEntries(
	dir: vscode.Uri,
	recursively: boolean,
	token: vscode.CancellationToken | undefined,
): Promise<ModOrHoi4FileEntry[]> {
	const nativePath = nativeWalk === null ? undefined : toNativeWalkPath(dir);
	if (nativePath !== undefined) {
		try {
			const walked = await nativeWalk!.walkFilesWithMtime(nativePath, {
				recursively,
				token,
				onWarning: (message) => Logger.warn(message),
			});
			return walked.map((entry) => ({
				relativePath: entry.relativePath,
				// The real path, not a hoi4installpath: one: whoever reads this file next should reach
				// the disk directly rather than back through the provider.
				uri: host().Uri.file(entry.fsPath),
				mtime: entry.mtime,
			}));
		} catch (cause) {
			if (cause instanceof CancelledError || !isMissingPathError(cause)) {
				throw cause;
			}
			// The folder went away between the probe that found it and the walk, or -- in the unit
			// tests -- its fsPath was never a real path to begin with. vscode.workspace.fs is the thing
			// that can still answer, and answering is what this did before there was a native walk.
		}
	}

	const names = recursively
		? await readDirFilesRecursively(dir)
		: await readDirFiles(dir);
	// No mtimes: readDirectory reports names and types only, so dating these costs a stat each and is
	// left to the caller, which knows whether it needs them at all. Entries reached through a link
	// list through their target like the native walk's do, with a visited directory set as its
	// cycle guard where the native walk has realpath.
	return names.map((relativePath) => ({
		relativePath,
		uri: host().Uri.joinPath(dir, relativePath),
		mtime: undefined,
	}));
}

/** The path on this disk a listing directory maps to, or undefined when there is not one to walk. */
function toNativeWalkPath(dir: vscode.Uri): string | undefined {
	if (dir.scheme === Hoi4FsSchema) {
		// Resolve the install path to a real path once per listing, so the walk never re-enters the
		// hoi4installpath: FileSystemProvider -- which only calls vscode.workspace.fs again, making
		// every vanilla stat two extension-host hops instead of one syscall.
		let installPath: vscode.Uri;
		try {
			installPath = getInstallPathUri();
		} catch {
			return undefined; // not configured at all: UserError
		}
		if (!isFileScheme(installPath) || !installPath.fsPath) {
			return undefined;
		}
		return path.join(installPath.fsPath, trimStart(dir.path, "/"));
	}

	// Anything else -- a remote workspace, vsls:, untitled: -- has no path on this disk.
	return isFileScheme(dir) && dir.fsPath ? dir.fsPath : undefined;
}

function isMissingPathError(cause: unknown): boolean {
	const code = (cause as { code?: unknown } | null)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}

async function lastModifiedOrUndefined(
	uri: vscode.Uri,
): Promise<number | undefined> {
	try {
		return await getLastModifiedAsync(uri);
	} catch {
		return undefined;
	}
}

interface FileSourceVisitor {
	/** A directory of this source that exists and could hold the requested folder. */
	directory(dir: vscode.Uri, listFailureMessage: string): Promise<void>;
	/**
	 * A DLC archive that holds `normalizedPath` as a directory: an explicit entry for it, or a
	 * folder implied by the files beneath it. What it hands back follows the caller's listing
	 * depth: the basenames directly under that entry, or every file beneath it relative to that
	 * entry when the caller asked for a recursive listing.
	 */
	dlcZip(
		zip: DlcZip,
		zipUri: vscode.Uri,
		normalizedPath: string,
	): Promise<void>;
}

/**
 * Walks the mod, HOI4 and DLC sources that could hold `relativePath`, in the same order
 * getFilePathFromModOrHOI4 resolves them, handing each one that exists to `visitor` -- awaited and in
 * order, because for a listing the first occurrence of a name is the one that wins.
 *
 * Both listings share this rather than each spelling the precedence out for itself. If they ever
 * disagreed about which source a name came from, an index would record one file's mtime and read
 * another file's contents, and stay quietly stale for as long as neither changed.
 *
 * Returns whether the name-only listing should deduplicate. Its workspace-only path retains
 * duplicate names for compatibility. Entry listings always deduplicate, so a path's URI and mtime
 * belong to the same first source that ordinary lookup selects.
 */
async function visitFileSources(
	relativePath: string,
	options: ListFilesOptions | null | undefined,
	visitor: FileSourceVisitor,
): Promise<boolean> {
	relativePath = relativePath.replace(/\/\/+|\\+/g, "/");
	if (escapesRelativeRoot(relativePath)) {
		return false;
	}

	let visitedParent = false;
	if (options?.mod !== false) {
		// Find in opened workspace folders
		if (options?.workspace !== false) {
			for (const folder of host().workspace.workspaceFolders ?? []) {
				const findPath = host().Uri.joinPath(folder.uri, relativePath);
				if (await isDirectory(findPath)) {
					await visitor.directory(
						findPath,
						`Failed to list workspace files in ${findPath}`,
					);
				}
			}
		}

		// Find in the mods this one extends
		if (options?.parent !== false) {
			for (const parent of options?.parentModUris ?? getParentModUris()) {
				const findPath = host().Uri.joinPath(parent, relativePath);
				if (await isDirectory(findPath)) {
					visitedParent = true;
					await visitor.directory(
						findPath,
						`Failed to list parent mod files in ${findPath}`,
					);
				}
			}
		}

		const replacePaths = await getReplacePaths();
		if (replacePaths) {
			for (const replacePath of replacePaths) {
				if (isSamePath(relativePath, replacePath)) {
					return true;
				}
			}
		}
	}

	if (options?.hoi4 === false) {
		return visitedParent;
	}

	// Find in HOI4 install path
	const conf = getConfiguration();
	const installPath = host().Uri.parse(Hoi4FsSchema + ":/");
	{
		const findPath = host().Uri.joinPath(installPath, relativePath);
		if (await isDirectory(findPath)) {
			await visitor.directory(
				findPath,
				`Failed to list HOI4 files in ${findPath}`,
			);
		}
	}

	// Find in HOI4 DLCs. Whether each one holds the folder is probed for all of them at once; the
	// visits still happen one at a time in DLC order, which is what the precedence rests on.
	if (conf.loadDlcContents) {
		const dlcs = await dlcZipPathsCache.get(installPath.toString());
		if (dlcs !== null && dlcZipCache !== null) {
			const dlcZips = await openDlcZips(dlcs);
			for (let i = 0; i < dlcs.length; i++) {
				const dlcZip = dlcZips[i];
				if (dlcZip?.hasDirectory(relativePath)) {
					await visitor.dlcZip(dlcZip, dlcs[i]!, relativePath);
				}
			}
		}

		const dlcFolders = await dlcPathsCache.get(installPath.toString());
		if (dlcFolders !== null) {
			const found = await probeDlcFolders(dlcFolders, relativePath, isDirectory);
			for (const findPath of found) {
				if (findPath !== null) {
					await visitor.directory(
						findPath,
						`Failed to list DLC files in ${findPath}`,
					);
				}
			}
		}
	}

	return true;
}

async function mapDlcFolders<T>(
	installPath: string,
	map: (dlcFolder: vscode.Uri, dlcFolderName: string) => Promise<T | null>,
): Promise<T[] | null> {
	const root = host().Uri.parse(installPath);
	const dlcRoots = (
		await Promise.all(
			dlcRootFolders.map(async (dlcRootFolder) => {
				const dlcPath = host().Uri.joinPath(root, dlcRootFolder);
				return (await isDirectory(dlcPath)) ? dlcPath : null;
			}),
		)
	).filter((dlcPath): dlcPath is vscode.Uri => dlcPath !== null);

	if (dlcRoots.length === 0) {
		return null;
	}

	const results: (T | null)[][] = await Promise.all(
		dlcRoots.map(async (dlcPath) => {
			const dlcFolders = await readDir(dlcPath);
			return await Promise.all(
				dlcFolders.map((dlcFolder) =>
					map(host().Uri.joinPath(dlcPath, dlcFolder), dlcFolder),
				),
			);
		}),
	);

	return results.flat().filter((result): result is T => result !== null);
}

function getDlcZipPaths(installPath: string): Promise<vscode.Uri[] | null> {
	return mapDlcFolders(installPath, async (dlcZipFolder) => {
		if (await isDirectory(dlcZipFolder)) {
			const files = await readDir(dlcZipFolder);
			const zipFile = files.find((file) => file.endsWith(".zip"));
			if (zipFile) {
				return host().Uri.joinPath(dlcZipFolder, zipFile);
			}
		}

		return null;
	});
}

function getDlcPaths(installPath: string): Promise<vscode.Uri[] | null> {
	return mapDlcFolders(installPath, async (dlcZipFolder, dlcFolder) => {
		if ((await isDirectory(dlcZipFolder)) && dlcFolder.startsWith("dlc")) {
			return dlcZipFolder;
		}

		return null;
	});
}

const descriptorListsCache = new PromiseCache({
	factory: getListsFromModFile,
	expireWhenChange: (key) => getLastModifiedAsync(host().Uri.parse(key)),
	life: 60 * 1000,
});

interface ModFile {
	replace_path: string[];
	focus_overlay_gfx: Enum;
	focus_icon_gfx: Enum;
	decision_gfx: Enum;
	inlay_window_gfx_roots: Enum;
	character_trait_structural_keys: Enum;
	modifier_format_files: Enum;
	idea_placeholder_icon?: string;
}

const modListSchema: SchemaDef<ModFile> = {
	replace_path: {
		_innerType: "string",
		_type: "array",
	},
	focus_overlay_gfx: "enum",
	focus_icon_gfx: "enum",
	decision_gfx: "enum",
	inlay_window_gfx_roots: "enum",
	character_trait_structural_keys: "enum",
	modifier_format_files: "enum",
	idea_placeholder_icon: "string",
};

interface DescriptorLists {
	replacePaths: string[];
	focusOverlayGfx: string[];
	focusIconGfx: string[];
	decisionGfx: string[];
	inlayWindowGfxRoots: string[];
	characterTraitStructuralKeys: string[];
	modifierFormatFiles: string[];
	ideaPlaceholderIcon: string[];
}

/**
 * Every `replace_path` in force: the working mod's, plus those of the parent mods it extends. The
 * game applies a `replace_path` from any loaded mod's descriptor, so a submod of Millennium Dawn
 * that declares none of its own still never sees vanilla's focus trees -- MD's descriptor took them
 * out. Without the parents' share, the listings held submod + parent + vanilla for every folder the
 * parent replaces, and the indexes resolved ids the game never loads.
 *
 * Undefined only when the working mod has no readable descriptor, as before; a parent without a
 * `descriptor.mod` is an ordinary checkout and simply contributes nothing.
 */
function getReplacePaths(): Promise<string[] | undefined> {
	return getDescriptorList("replacePaths");
}

/**
 * The `focus_overlay_gfx` files named by the working mod's descriptor and its parent mods'
 * descriptors: the .gfx files, besides the game's own `interface/goals.gfx`, that define focus
 * overlay sprites. The game ignores the key; it is how a mod tells the focus tree preview where its
 * overlays live, so a submod inherits the overlays of the mod it extends.
 */
export async function getDescriptorFocusOverlayGfx(): Promise<string[]> {
	return (await getDescriptorList("focusOverlayGfx")) ?? [];
}

/**
 * The `focus_icon_gfx` files named by the working mod's descriptor and its parent mods'
 * descriptors: .gfx files, or folders of them, the Focus Icon Catalog shows besides the game's
 * `interface/goals.gfx` and every .gfx whose name mentions goals or focuses. The game ignores the key.
 */
export async function getDescriptorFocusIconGfx(): Promise<string[]> {
	return (await getDescriptorList("focusIconGfx")) ?? [];
}

/**
 * The `decision_gfx` files named by the working mod's descriptor and its parent mods' descriptors:
 * the .gfx files, besides the game's own `interface/decisions.gfx`, that define decision sprites.
 * Like `focus_overlay_gfx`, the game ignores the key; it tells the decision preview where to look.
 */
export async function getDescriptorDecisionGfx(): Promise<string[]> {
	return (await getDescriptorList("decisionGfx")) ?? [];
}

/**
 * The `inlay_window_gfx_roots` folders named by the working mod's descriptor and its parent mods'
 * descriptors: where the focus tree preview looks first for the sprites of focus inlay windows,
 * before scanning the whole interface/ folder. Like `decision_gfx`, the game ignores the key.
 */
export async function getDescriptorInlayWindowGfxRoots(): Promise<string[]> {
	return (await getDescriptorList("inlayWindowGfxRoots")) ?? [];
}

/**
 * The `character_trait_structural_keys` named by the working mod's descriptor and its parent mods'
 * descriptors: flat keys the mod writes on its traits that describe the trait rather than grant a
 * modifier, so the character preview leaves them off the trait cards. Like `decision_gfx`, the game
 * ignores the key.
 */
export async function getDescriptorCharacterTraitStructuralKeys(): Promise<string[]> {
	return (await getDescriptorList("characterTraitStructuralKeys")) ?? [];
}

/**
 * The `modifier_format_files` named by the working mod's descriptor and its parent mods'
 * descriptors: files in the `common/modifier_definitions` syntax that say how the previews show a
 * modifier the game defines internally, where the built-in formats do not match what the mod needs.
 * Like `decision_gfx`, the game ignores the key.
 */
export async function getDescriptorModifierFormatFiles(): Promise<string[]> {
	return (await getDescriptorList("modifierFormatFiles")) ?? [];
}

/**
 * The `idea_placeholder_icon` images named by the working mod's descriptor, then its parent mods'
 * descriptors: what the idea preview draws for a picture that does not resolve. Like
 * `decision_gfx`, the game ignores the key; the preview uses the first of them that exists.
 */
export async function getDescriptorIdeaPlaceholderIcon(): Promise<string[]> {
	return (await getDescriptorList("ideaPlaceholderIcon")) ?? [];
}

async function getDescriptorList(
	list: keyof DescriptorLists,
): Promise<string[] | undefined> {
	const own = await getOwnDescriptorLists();
	if (own === undefined) {
		return undefined;
	}

	const parents = getParentModUris();
	if (parents.length === 0) {
		return own[list];
	}

	const merged = [...own[list]];
	for (const parent of parents) {
		const descriptor = host().Uri.joinPath(parent, "descriptor.mod");
		try {
			if (await isFile(descriptor)) {
				merged.push(...(await descriptorListsCache.get(descriptor.toString()))[list]);
			}
		} catch (e) {
			error(e);
		}
	}
	return merged;
}

async function getOwnDescriptorLists(): Promise<DescriptorLists | undefined> {
	const modFile = await getSelectedModFileUri();

	try {
		if (modFile && (await isFile(modFile))) {
			const result = await descriptorListsCache.get(modFile.toString());
			updateSelectedModFileStatus(modFile);
			return result;
		}
	} catch (e) {
		error(e);
	}

	updateSelectedModFileStatus(modFile, true);
	return undefined;
}

async function getListsFromModFile(
	absolutePath: string,
): Promise<DescriptorLists> {
	const content = (await readFile(host().Uri.parse(absolutePath))).toString();
	const node = parseHoi4File(
		content,
		localize("infile", "In file {0}:\n", absolutePath),
	);
	const modFile = convertNodeToJson<ModFile>(node, modListSchema);
	return {
		replacePaths: modFile.replace_path.filter((v): v is string => typeof v === "string"),
		focusOverlayGfx: modFile.focus_overlay_gfx._values,
		focusIconGfx: modFile.focus_icon_gfx._values,
		decisionGfx: modFile.decision_gfx._values,
		inlayWindowGfxRoots: modFile.inlay_window_gfx_roots._values,
		characterTraitStructuralKeys: modFile.character_trait_structural_keys._values,
		modifierFormatFiles: modFile.modifier_format_files._values,
		ideaPlaceholderIcon: typeof modFile.idea_placeholder_icon === "string" ? [modFile.idea_placeholder_icon] : [],
	};
}
