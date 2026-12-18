import type * as vscode from 'vscode';
import { host } from './host';
import { contextContainer } from '../context';
import { Logger } from './logger';
import { fnv1a64Hex } from './hash';
import { readFile, writeFile, mkdirs, getFileStampAsync, getConfiguration, uriToFilePathWhenPossible } from './vsccommon';
import { getParentModUris } from './parentmods';
import { createTimeSlicer, FileStamp, mapLimit } from './common';
import { pathIdentity } from './nodecommon';
import { getEffectiveInstallPathUri } from './installpath';
import { isRecord } from './messageguards';

interface CacheManifest {
    version: number;
    /** Independent of the index's record format: only successful reads may be marked fresh. */
    successfulReadsOnly?: true;
    entries: CacheFileEntry[];
}

interface CacheFileEntry extends FileStamp {
    filePath: string;
}

export interface StalenessResult {
    stale: string[];
    removed: string[];
    added: string[];
}

const MTIME_CONCURRENCY = 32;

const CACHE_ROOT = 'indexCache';

/** The effective vanilla inputs, including a web or remote folder-picker override. */
export function indexSourceIdentity(): string {
    const conf = getConfiguration();
    const install = getEffectiveInstallPathUri();
    return JSON.stringify([install ? pathIdentity(uriToFilePathWhenPossible(install)) : '', !!conf.loadDlcContents]);
}

/**
 * A short, stable name for "the thing being indexed", so two mods opened in the same VS Code
 * profile get two caches instead of overwriting each other's.
 *
 * The identity includes the installation and DLC setting, the selected `modFile`, and the
 * workspace folders and parent mod paths in precedence order. A plain FNV-1a hash rather than
 * `node:crypto`, because this module
 * is loaded in the web build too (where it never reaches disk at all) and because a collision
 * costs no more than two mods sharing one cache -- which is exactly today's behaviour.
 *
 * The vanilla (`.global`) halves are namespaced along with the mod's, so a second mod rebuilds them
 * once. That is a few seconds of the shared parse queue, and it buys one identity rule instead of
 * two.
 */
export function cacheNamespaceFor(
    modFile: string | undefined,
    workspaceFolderUris: readonly string[],
    parentModPaths: readonly string[] = [],
    sourceIdentity?: string,
): string {
    // Invalidate caches written when workspace-only index listings selected the last duplicate.
    const parts: string[] = ['workspace-order:v2'];
    if (sourceIdentity !== undefined) { parts.push('source:' + sourceIdentity); }

    const mod = modFile?.trim();
    if (mod) {
        parts.push('mod:' + pathIdentity(mod));
    }

    for (const uri of workspaceFolderUris) {
        parts.push('ws:' + uri);
    }

    for (const parent of parentModPaths) {
        const trimmed = parent.trim();
        if (trimmed) {
            parts.push('parent:' + pathIdentity(trimmed));
        }
    }

    return fnv1a64Hex(parts.join('\n'));
}


/** The inputs to `cacheNamespaceFor`, each read defensively -- none is worth failing over. */
function cacheNamespace(parentModUris?: readonly vscode.Uri[], sourceIdentity = indexSourceIdentity()): string {
    let modFile: string | undefined;
    let parentModPaths: string[] = [];
    try {
        const conf = getConfiguration();
        modFile = conf.modFile as string | undefined;
        // The effective list, dependencies included: two `.mod` files that resolve differently
        // under the same setting must not share a cache. A supplied list is the snapshot captured
        // by an index build, so a later dependency refresh cannot mix its namespace with its files.
        parentModPaths = (parentModUris ?? getParentModUris())
            .map(uriToFilePathWhenPossible);
    } catch {
        modFile = undefined;
        parentModPaths = [];
    }

    let folders: string[] = [];
    try {
        folders = (host().workspace.workspaceFolders ?? []).map(f => f.uri.toString());
    } catch {
        folders = [];
    }

    return cacheNamespaceFor(modFile, folders, parentModPaths, sourceIdentity);
}

export type CacheScope = vscode.Uri | null;

export function captureCacheScope(
    parentModUris?: readonly vscode.Uri[],
    sourceIdentity?: string,
): CacheScope {
    const ctx = contextContainer.current;
    if (!ctx || IS_WEB_EXT) {
        return null;
    }
    return host().Uri.joinPath(ctx.globalStorageUri, CACHE_ROOT, cacheNamespace(parentModUris, sourceIdentity));
}

// Keyed on the directory rather than memoized once, because the namespace can change inside a
// session: a workspace folder is added, or the `modFile` setting is pointed at another mod.
const cacheDirPromises = new Map<string, Promise<vscode.Uri | null>>();

export function ensureCacheDir(scope: CacheScope = captureCacheScope()): Promise<vscode.Uri | null> {
    const dir = scope;
    if (!dir) {
        return Promise.resolve(null);
    }

    const key = dir.toString();
    let pending = cacheDirPromises.get(key);
    if (!pending) {
        pending = (async () => {
            try { await mkdirs(dir); } catch (cause) {
                Logger.debug(`[Index] could not create cache directory ${dir.fsPath}: ${cause}`);
                // Forget the failure so the next save tries again.
                cacheDirPromises.delete(key);
                return dir;
            }
            // One line per namespace, so a bug report about the wrong cache says which one it used.
            Logger.info(`[Index] cache directory: ${dir.fsPath}`);
            void removeUnnamespacedCaches();
            void removeSingleDocumentCaches(dir);
            return dir;
        })();
        cacheDirPromises.set(key, pending);
    }
    return pending;
}

let removedUnnamespacedCaches = false;

/**
 * The caches written before the namespacing above sit loose in `indexCache/` under names no one
 * reads any more. Delete them once per session rather than leaving them on disk forever. The
 * namespaces are directories, so only files are touched, and every part of this is best-effort:
 * a cache tidy-up must never be able to fail a build.
 */
async function removeUnnamespacedCaches(): Promise<void> {
    if (removedUnnamespacedCaches) {
        return;
    }
    removedUnnamespacedCaches = true;

    const ctx = contextContainer.current;
    if (!ctx || IS_WEB_EXT) {
        return;
    }

    try {
        const root = host().Uri.joinPath(ctx.globalStorageUri, CACHE_ROOT);
        const entries = await host().workspace.fs.readDirectory(root);
        let removed = 0;
        for (const [name, type] of entries) {
            if (type !== host().FileType.File || !name.endsWith('.json')) {
                continue;
            }
            try {
                await host().workspace.fs.delete(host().Uri.joinPath(root, name));
                removed++;
            } catch (cause) {
                Logger.debug(`[Index] could not remove legacy cache ${name}: ${cause}`);
            }
        }
        if (removed > 0) {
            Logger.info(`[Index] removed ${removed} cache file(s) written before caches were per-mod.`);
        }
    } catch {
        // No cache directory yet, or no delete support -- either way there is nothing to clean.
    }
}

/**
 * The data files written before the line-per-record format, as `<index>.data.json`. Nothing reads
 * them any more, and the localisation one alone could run to hundreds of megabytes, so they go the
 * first time a session touches their namespace. Best-effort, like the tidy-up above.
 */
async function removeSingleDocumentCaches(dir: vscode.Uri): Promise<void> {
    try {
        const entries = await host().workspace.fs.readDirectory(dir);
        for (const [name, type] of entries) {
            if (type !== host().FileType.File || !name.endsWith('.data.json')) {
                continue;
            }
            try {
                await host().workspace.fs.delete(host().Uri.joinPath(dir, name));
            } catch (cause) {
                Logger.debug(`[Index] could not remove legacy cache ${name}: ${cause}`);
            }
        }
    } catch {
        // Nothing listed, nothing to remove.
    }
}

export async function saveCacheManifest(indexName: string, filePaths: string[], stamps: Map<string, FileStamp>, version: number, scope?: CacheScope): Promise<void> {
    const dir = await ensureCacheDir(scope);
    if (!dir) { return; }
    try {
        const manifest: CacheManifest = {
            version,
            successfulReadsOnly: true,
            entries: filePaths.map(fp => {
                const stamp = stamps.get(fp);
                return { filePath: fp, mtime: stamp?.mtime ?? 0, size: stamp?.size ?? 0 };
            }),
        };
        const uri = host().Uri.joinPath(dir, `${indexName}.manifest.json`);
        await writeFile(uri, Buffer.from(JSON.stringify(manifest)));
    } catch (e) {
        Logger.error(`Failed to save cache manifest for ${indexName}: ${e}`);
        throw e;
    }
}

export async function loadCacheManifest(indexName: string, expectedVersion: number, scope?: CacheScope): Promise<CacheManifest | null> {
    const dir = scope === undefined ? captureCacheScope() : scope;
    if (!dir) { return null; }
    try {
        const uri = host().Uri.joinPath(dir, `${indexName}.manifest.json`);
        const data = (await readFile(uri)).toString();
        const manifest: CacheManifest = JSON.parse(data);
        // A newer record format can still have been written before failed reads were excluded.
        // Keep this migration independent of each index's record-format version.
        if (manifest.version !== expectedVersion || manifest.successfulReadsOnly !== true) { return null; }
        return Array.isArray(manifest.entries) && manifest.entries.every(isCacheFileEntry) ? manifest : null;
    } catch {
        return null;
    }
}

function isCacheFileEntry(entry: unknown): entry is CacheFileEntry {
    // Manifests written before size joined the manifest fail here, so loading them returns null and
    // the half is rebuilt cold rather than trusted on mtime alone.
    return isRecord(entry) && typeof entry.filePath === 'string' && Number.isFinite(entry.mtime) && Number.isFinite(entry.size);
}

/*
 * The data file is one JSON record per line, then a last line holding the record count.
 *
 * It used to be the whole index as a single JSON document, stringified and parsed in one
 * synchronous call each way. On a mod the size of Millennium Dawn that was one string of hundreds
 * of megabytes, which held the extension host for seconds and at the top end ran past V8's maximum
 * string length. Line by line, no string is larger than one record, and both directions hand the
 * event loop back between slices.
 *
 * The count is what makes a write cut short detectable: a file truncated exactly at a line
 * boundary still parses line for line, and without it the build would trust a cache that silently
 * lost the files at its end.
 */
const CACHE_DATA_EXTENSION = '.data.jsonl';
const CACHE_WRITE_CHUNK = 1024 * 1024;
const NEWLINE = 0x0a;

export async function saveCacheRecords(indexName: string, records: readonly unknown[], scope?: CacheScope): Promise<void> {
    const dir = await ensureCacheDir(scope);
    if (!dir) { return; }
    try {
        const slice = createTimeSlicer();
        const chunks: Buffer[] = [];
        let lines: string[] = [];
        let pendingLength = 0;
        for (const record of records) {
            const line = JSON.stringify(record);
            lines.push(line);
            pendingLength += line.length + 1;
            if (pendingLength >= CACHE_WRITE_CHUNK) {
                chunks.push(Buffer.from(lines.join('\n') + '\n'));
                lines = [];
                pendingLength = 0;
            }
            await slice();
        }
        lines.push(String(records.length));
        chunks.push(Buffer.from(lines.join('\n') + '\n'));

        const uri = host().Uri.joinPath(dir, `${indexName}${CACHE_DATA_EXTENSION}`);
        await writeFile(uri, Buffer.concat(chunks));
    } catch (e) {
        Logger.error(`Failed to save cache data for ${indexName}: ${e}`);
        throw e;
    }
}

/**
 * The cached records, or null when there is no data file to read. Throws when the file is there but
 * is not a complete cache -- a line that does not parse, or a count that is missing or wrong.
 */
export async function loadCacheRecords(indexName: string, scope?: CacheScope): Promise<unknown[] | null> {
    const dir = scope === undefined ? captureCacheScope() : scope;
    if (!dir) { return null; }
    let data: Buffer;
    try {
        data = await readFile(host().Uri.joinPath(dir, `${indexName}${CACHE_DATA_EXTENSION}`));
    } catch {
        return null;
    }

    // Splitting on the newline byte is safe: JSON escapes newlines inside strings, and no byte of a
    // multi-byte UTF-8 sequence is 0x0A.
    const slice = createTimeSlicer();
    const lines: unknown[] = [];
    let start = 0;
    while (start < data.length) {
        let end = data.indexOf(NEWLINE, start);
        if (end < 0) {
            end = data.length;
        }
        if (end > start) {
            lines.push(JSON.parse(data.toString('utf8', start, end)));
        }
        start = end + 1;
        await slice();
    }

    const count = lines.pop();
    if (typeof count !== 'number' || count !== lines.length) {
        throw new Error(`${indexName}: cache data is incomplete`);
    }
    return lines;
}

export async function getFileStamps(relativePaths: string[], resolveUri: (relativePath: string) => Promise<vscode.Uri | undefined>): Promise<Map<string, FileStamp>> {
    // A worker pool rather than fixed waves: a wave waited for its slowest stat before the next
    // one started, so one slow file idled the other 29 slots.
    const stamps = await mapLimit(relativePaths, MTIME_CONCURRENCY, async (relativePath) => {
        try {
            const uri = await resolveUri(relativePath);
            return uri ? await getFileStampAsync(uri) : undefined;
        } catch {
            // File doesn't exist or is inaccessible
            return undefined;
        }
    });
    const result = new Map<string, FileStamp>();
    for (let i = 0; i < relativePaths.length; i++) {
        const stamp = stamps[i];
        if (stamp !== undefined) {
            result.set(relativePaths[i]!, stamp);
        }
    }
    return result;
}

/** Every timer that has begun a phase and not finished yet, for the heartbeat and the status report. */
const liveTimers = new Set<IndexTimer>();
const HEARTBEAT_INTERVAL = 15 * 1000;
let heartbeat: NodeJS.Timeout | null = null;

function startHeartbeat(): void {
    if (heartbeat) {
        return;
    }
    heartbeat = setInterval(() => {
        if (liveTimers.size === 0) {
            stopHeartbeat();
            return;
        }
        Logger.info(`[Index] still working: ${describeLiveIndexBuilds().join('; ')}`);
    }, HEARTBEAT_INTERVAL);
    // Never hold the host process open just to print progress.
    (heartbeat as unknown as { unref?: () => void }).unref?.();
}

function stopHeartbeat(): void {
    if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
    }
}

/**
 * One line per index build currently in flight, e.g.
 * `ideaSwapIndex.workspace phase=parse 1240/3850 for 12s`. A build that finishes normally logs its
 * own breakdown; this is what makes a build that *doesn't* finish diagnosable.
 */
export function describeLiveIndexBuilds(): string[] {
    return [...liveTimers].map(t => t.describe());
}

export class IndexTimer {
    private readonly name: string;
    private readonly start: number;
    private lastMark: number;
    private readonly phases: { name: string; ms: number }[] = [];
    private currentPhase: string | undefined;
    private done = 0;
    private total = 0;

    constructor(name: string) {
        this.name = name;
        this.start = Date.now();
        this.lastMark = this.start;
    }

    /** Closes the phase that was running (recording its duration) and opens `phaseName`. */
    begin(phaseName: string): void {
        this.closeCurrentPhase();
        this.currentPhase = phaseName;
        this.done = 0;
        this.total = 0;
        liveTimers.add(this);
        startHeartbeat();
    }

    /** Progress within the current phase, surfaced by the heartbeat and the status report. */
    progress(done: number, total: number): void {
        this.done = done;
        this.total = total;
    }

    describe(): string {
        const elapsed = Math.round((Date.now() - this.start) / 1000);
        const counts = this.total > 0 ? ` ${this.done}/${this.total}` : '';
        return `${this.name} phase=${this.currentPhase ?? 'none'}${counts} for ${elapsed}s`;
    }

    /** Closes the last phase, logs the breakdown, and takes this timer out of the live set. */
    end(fileCount: number, parsedCount: number): void {
        this.closeCurrentPhase();
        this.dispose();
        const total = Date.now() - this.start;
        const breakdown = this.phases.map(p => `${p.name}=${p.ms}ms`).join(', ');
        Logger.info(`[Timer] ${this.name}: ${total}ms total (${breakdown}) | ${fileCount} files, ${parsedCount} parsed`);
    }

    /** Stops tracking this build without logging, for the failure path. Safe to call twice. */
    dispose(): void {
        this.currentPhase = undefined;
        liveTimers.delete(this);
        if (liveTimers.size === 0) {
            stopHeartbeat();
        }
    }

    private closeCurrentPhase(): void {
        const now = Date.now();
        if (this.currentPhase !== undefined) {
            this.phases.push({ name: this.currentPhase, ms: now - this.lastMark });
        }
        this.lastMark = now;
    }
}

export function computeStaleFiles(manifest: CacheManifest, currentStamps: Map<string, FileStamp>): StalenessResult {
    const cachedPaths = new Set(manifest.entries.map(e => e.filePath));

    const stale: string[] = [];
    const removed: string[] = [];
    const added: string[] = [];

    for (const entry of manifest.entries) {
        const currentStamp = currentStamps.get(entry.filePath);
        if (!currentStamp) {
            removed.push(entry.filePath);
        } else if (currentStamp.mtime !== entry.mtime || currentStamp.size !== entry.size) {
            // An edit that keeps both size and mtime (for example a same-length replacement with
            // preserved timestamps) is still indistinguishable from no change.
            stale.push(entry.filePath);
        }
    }

    for (const filePath of currentStamps.keys()) {
        if (!cachedPaths.has(filePath)) {
            added.push(filePath);
        }
    }

    return { stale, removed, added };
}
