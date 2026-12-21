import type * as vscode from "vscode";
import {
	computeStaleFiles,
	IndexTimer,
	loadCacheManifest,
	loadCacheRecords,
	saveCacheRecords,
	saveCacheManifest,
	captureCacheScope,
	CacheScope,
	indexSourceIdentity,
} from "./indexCache";
import { indexParseQueue, IndexProgress } from "./indexBuild";
import { IndexFile, IndexListing, toIndexFiles } from "./indexListing";
import { FileSourceOptions, isUnsavedRead, readFileFromModOrHOI4 } from "./fileloader";
import { createTimeSlicer, FileStamp } from "./common";
import { localize } from "./i18n";
import { describeParseFailure, Logger } from "./logger";
import {
	captureModDependencySnapshot,
	isModDependencyGenerationCurrent,
	whenModDependenciesSettled,
} from "./moddependencies";

export interface IndexBuildContext {
	readonly cacheScope: CacheScope;
	readonly sourceIdentity: string;
	readonly dependencyGeneration: number;
	readonly parentModUris: readonly vscode.Uri[];
}

/** Captures all dependency-sensitive inputs once for the complete index build. */
export async function captureIndexBuildContext(): Promise<IndexBuildContext> {
	const snapshot = await captureModDependencySnapshot();
	const sourceIdentity = indexSourceIdentity();
	return {
		cacheScope: captureCacheScope(snapshot.parentModUris, sourceIdentity),
		sourceIdentity,
		dependencyGeneration: snapshot.generation,
		parentModUris: snapshot.parentModUris,
	};
}

const pendingCacheWrites = new Map<string, Promise<void>>();
const cacheGenerations = new Map<string, number>();

function cacheWriteKey(
	cacheName: string,
	scope: CacheScope,
): string | undefined {
	return scope ? `${scope.toString()}\n${cacheName}` : undefined;
}

async function waitForCacheWrite(key: string | undefined): Promise<void> {
	if (key !== undefined) {
		await pendingCacheWrites.get(key);
	}
}

function queueCacheWrite(
	key: string | undefined,
	cacheName: string,
	records: readonly unknown[],
	filePaths: string[],
	stamps: Map<string, FileStamp>,
	version: number,
	scope: CacheScope,
	generation: number | undefined,
	isCurrent?: () => boolean,
): void {
	if (key === undefined) {
		return;
	}

	const previous = pendingCacheWrites.get(key) ?? Promise.resolve();
	const write = previous.then(async () => {
		if (isCurrent && !isCurrent()) { return; }
		if (
			generation !== undefined &&
			!isModDependencyGenerationCurrent(generation)
		) {
			return;
		}
		// Once writing starts, finish the captured pair in its captured source namespace.
		// A setting change during I/O must not leave new records behind an older manifest.
		await saveCacheRecords(cacheName, records, scope);
		if (
			generation !== undefined &&
			!isModDependencyGenerationCurrent(generation)
		) {
			return;
		}
		await saveCacheManifest(cacheName, filePaths, stamps, version, scope);
	});
	const tracked = write.catch((e) => {
		Logger.error(`Cache save failed for ${cacheName}: ${e}`);
	});
	pendingCacheWrites.set(key, tracked);
	void tracked.finally(() => {
		if (pendingCacheWrites.get(key) === tracked) {
			pendingCacheWrites.delete(key);
		}
	});
}

/*
 * One build of one half of one index.
 *
 * Every index is built in two halves -- the vanilla install and the workspace -- and all four
 * indexes did it with the same hundred lines: start a timer, list the files, load the manifest,
 * work out what is still fresh, restore that from the cache, parse whatever is left through the
 * shared queue while reporting progress, then write the cache back. Those copies were identical
 * down to the comment text, which is why every fix to the indexing had to be made four times.
 *
 * What genuinely differs between them is the shape of what they cache, so that is what the two
 * callbacks cover: `hydrate` puts one cached record back into the live index, and `serialize` hands
 * back the records that should be written. Everything else is here.
 *
 * A cache is a list of small records -- in practice one per indexed file -- rather than one
 * document, so that neither the write nor the load ever holds the whole index as a single string,
 * and both can give the extension host back its event loop as they go.
 */
export interface IndexHalfSpec<TRecord> {
	/** Names the cache files and the timer's phases, e.g. `"gfxIndex.workspace"`. */
	cacheName: string;
	/** Bump to make previously written caches be ignored rather than misread. */
	version: number;
	listFiles: (token: vscode.CancellationToken) => Promise<IndexListing>;
	/**
	 * Restore one cached record unless its file is in `skipFiles` -- those are the files about to be
	 * re-parsed or gone. Called once per record. Throwing here is treated as a corrupt cache, exactly
	 * as a record that fails to parse is, and the build falls back to parsing everything.
	 */
	hydrate: (record: TRecord, skipFiles: Set<string>) => void;
	/** When supplied, only records in the current listing may be restored. */
	recordFilePath?: (record: TRecord) => string;
	/** Names the file of a cached record that no longer answers for it, so an unchanged file is parsed again. */
	recordToReparse?: (record: TRecord) => string | undefined;
	/** Parses one file into the live index. Returns false on a reported read or parse failure. */
	parseFile: (file: IndexFile) => Promise<boolean>;
	/**
	 * The live index as the records it should be cached as. Captured synchronously, but written over
	 * later ticks, so anything an edit or a rebuild mutates in place has to be copied here rather
	 * than referenced.
	 */
	serialize: () => TRecord[];
	/** Dependency generation and scope captured before the build listed any files. */
	dependencyGeneration?: number;
	cacheScope?: CacheScope;
	/** Reject obsolete source generations before they can persist their records. */
	isCurrent?: () => boolean;
	/** Directory refreshes must include surviving dirty editor buffers, regardless of mtimes. */
	forceReparse?: boolean;
}

export async function buildIndexHalf<TRecord>(
	spec: IndexHalfSpec<TRecord>,
	progress: IndexProgress,
): Promise<void> {
	const timer = new IndexTimer(spec.cacheName);
	try {
		await buildIndexHalfWithTimer(spec, progress, timer);
	} finally {
		// A build that threw must not leave a phase behind in the live-build report.
		timer.dispose();
	}
}

async function buildIndexHalfWithTimer<TRecord>(
	spec: IndexHalfSpec<TRecord>,
	progress: IndexProgress,
	timer: IndexTimer,
): Promise<void> {
	const { cacheName, version } = spec;

	// A caller with a captured context already waited and supplies the same parent snapshot to the
	// listing and cache namespace. Standalone half builds retain the wait here.
	if (spec.dependencyGeneration === undefined) {
		await whenModDependenciesSettled();
	}

	// The listing runs here rather than in the caller so that the timer covers it. On a desktop
	// install it is now the directory walk and the stamps together, which is where a slow cold build
	// spends its time, and it used to happen before the timer existed.
	// Captured before the listing so a slow walk never pairs the new namespace with an old one.
	const cacheScope =
		spec.cacheScope !== undefined ? spec.cacheScope : captureCacheScope();
	const writeKey = cacheWriteKey(cacheName, cacheScope);
	const dependencyChanged =
		spec.dependencyGeneration !== undefined &&
		writeKey !== undefined &&
		cacheGenerations.get(writeKey) !== undefined &&
		cacheGenerations.get(writeKey) !== spec.dependencyGeneration;
	if (writeKey !== undefined && spec.dependencyGeneration !== undefined) {
		cacheGenerations.set(writeKey, spec.dependencyGeneration);
	}
	await waitForCacheWrite(writeKey);

	timer.begin("list");
	const { filePaths, uris, stamps } = await spec.listFiles(progress.token);

	timer.begin("cache");
	const manifest = dependencyChanged || spec.forceReparse
		? null
		: await loadCacheManifest(cacheName, version, cacheScope);
	let filesToParse = filePaths;

	// Set when a warm build can reuse the whole cache: every record hydrated, nothing stale, added
	// or removed. Set false by anything that falls back to parsing -- a missing manifest, a corrupt
	// data file, or a changed dependency generation that skips the manifest.
	let cacheRestored = false;
	let hasChanges = false;

	if (manifest) {
		const staleness = computeStaleFiles(manifest, stamps);
		hasChanges =
			staleness.stale.length > 0 ||
			staleness.removed.length > 0 ||
			staleness.added.length > 0;

		// Whatever is still fresh gets reused, however much of the listing changed. This used to be
		// gated on stale + removed + added being fewer than the files listed, so a large pull -- or
		// a manifest naming files that have since been deleted, which count towards that sum but
		// not towards the listing -- threw away a cache that was still most of the way good. The
		// stale files have to be parsed either way, so counting them only ever added work.
		try {
			const records = await loadCacheRecords(cacheName, cacheScope);
			if (records) {
				// A listed file with no stamp cannot be vouched for, whether or not the manifest names it.
				const reparse = new Set([...staleness.stale, ...staleness.added, ...filePaths.filter((path) => !stamps.has(path))]);
				const skipFiles = new Set([...reparse, ...staleness.removed]);
				const slice = createTimeSlicer();
				const currentFiles = new Set(filePaths);
				for (const record of records) {
					// Older failed/retried builds could save entries absent from their manifest.
					if (!spec.recordFilePath || currentFiles.has(spec.recordFilePath(record as TRecord))) {
						spec.hydrate(record as TRecord, skipFiles);
						const outdated = spec.recordToReparse?.(record as TRecord);
						if (outdated !== undefined) {
							reparse.add(outdated);
						}
					}
					await slice();
				}
				filesToParse = [...reparse];
				// Only after every record survived: a hydrate that throws above lands in the
				// catch below and parses everything.
				cacheRestored = true;
			}
		} catch {
			Logger.warn(`${cacheName}: cache data corrupted, full rebuild`);
			filesToParse = filePaths;
		}
	}

	timer.begin("parse");
	let parsed = 0;
	// Left out of the manifest, so the next start parses them again.
	const uncached = new Set<string>();
	const toParse = toIndexFiles(filesToParse, uris);
	progress.report(0, toParse.length);
	await indexParseQueue.map(
		toParse,
		async (file) => {
			if (!(await spec.parseFile(file)) || file.unsaved) {
				uncached.add(file.path);
			}
			timer.progress(++parsed, toParse.length);
			progress.report(parsed, toParse.length);
		},
		{ token: progress.token },
	);
	timer.end(filePaths.length, filesToParse.length);

	// Fire-and-forget, but data must finish before the manifest can point readers at it. The payload
	// is captured before a follow-on rebuild resets the live index, and writes are serialized per
	// namespace so an old generation cannot finish after its corrective build.
	// Skip the serialize-and-write when nobody can persist it, and when the restored cache
	// already is the whole listing. Every other arrival still writes.
	const skipCacheWrite =
		writeKey === undefined ||
		(spec.isCurrent !== undefined && !spec.isCurrent()) ||
		(cacheRestored && !hasChanges && !dependencyChanged && filesToParse.length === 0);
	if (!skipCacheWrite) {
		queueCacheWrite(
			writeKey,
			cacheName,
			spec.serialize(),
			filePaths.filter((path) => !uncached.has(path)),
			stamps,
			version,
			cacheScope,
			spec.dependencyGeneration,
			spec.isCurrent,
		);
	}
}

/**
 * Reads one file an index is about to parse, returning undefined when it cannot be read.
 *
 * A file that was listed but cannot be read -- deleted between the listing and the read, or locked
 * -- costs that one file and nothing else. Reading used to sit outside the try in some of these,
 * so one such file rejected the whole build and left the index half-populated for the session.
 */
export async function readIndexFileContent(
	indexName: string,
	file: IndexFile,
	options: FileSourceOptions,
): Promise<Buffer | undefined> {
	try {
		const [buffer, readFrom] = await readFileFromModOrHOI4(file.path, options, file.uri);
		file.unsaved = isUnsavedRead(readFrom);
		return buffer;
	} catch (e) {
		Logger.warn(`${indexName}: can't read ${file.path}: ${e}`);
		return undefined;
	}
}

/**
 * Reports a file that was read but could not be parsed, saying whether it came from the vanilla
 * install, a parent mod or the mod itself.
 *
 * The message was written out separately by each index, against its own copy of the same three
 * localisation keys -- and the gfx index had no message at all, only a UserError sent to the debug
 * console, which never reached the output channel.
 */
export function reportIndexParseFailure(
	filePath: string,
	options: FileSourceOptions,
	cause: unknown,
): void {
	const source = options.hoi4
		? localize("index.vanilla", "[Vanilla]")
		: options.workspace === false
			? localize("index.parent", "[Parent mod]")
			: localize("index.mod", "[Mod]");
	const failure = localize(
		"index.parseFailure",
		"Parsing failed! Please check if the file has issues!",
	);

	Logger.error(
		`${source} ${filePath} ${failure}\n${describeParseFailure(cause)}`,
	);
}
