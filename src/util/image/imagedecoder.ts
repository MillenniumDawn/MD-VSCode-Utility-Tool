// DDS/TGA -> PNG decode abstraction. On the desktop (node) build it offloads decoding to a pool of
// long-lived worker_threads workers so a focus tree full of DDS icons doesn't stall the extension
// host. The pool grows on demand: a single DDS view spawns one worker, while a render that queues
// many decodes at once (a focus tree) widens the pool so the CPU-bound DDS/TGA->PNG conversion
// parallelizes across cores instead of serializing on one thread. On the web build (or when no
// worker can be spawned, after every worker crashes, or when a job fails on its worker for a reason
// other than bad input or a timeout) it falls back to a synchronous decode that is byte-for-byte
// identical to the original inline getImage path, one picture per turn of the event loop.
//
// worker_threads and every other node-only require live strictly inside `if (!IS_WEB_EXT)` blocks
// (mirroring fileloader.ts) so terser dead-code-eliminates them from the web bundle.
import * as path from "path";
import { PNG } from "pngjs";
import { DDS } from "./dds";
import { ddsToPng, encodePng, isPngBuffer, pngToPng, tgaToPng } from "./converter";
import { UserError, yieldToEventLoop } from "../common";
import { debug, error } from "../debug";
import { getConfiguration } from "../vsccommon";
import type { CorneredTileSpriteType, SpriteType } from "../../hoiformat/spritetype";

export interface DecodedImage {
	pngBuffer: Buffer;
	width: number;
	height: number;
}

type WorkerInstance = import("worker_threads").Worker;

interface WorkerResponse {
	id: number;
	png?: ArrayBuffer;
	frames?: ArrayBuffer[];
	sprites?: (SpriteType | CorneredTileSpriteType)[];
	width?: number;
	height?: number;
	error?: { message: string; name: string };
}

interface PendingJob {
	// The caller-owned source Buffer, held by reference until the job is admitted to a worker.
	buffer: Buffer;
	kind: JobKind;
	frames?: number;
	resolve: (response: WorkerResponse) => void;
	reject: (reason: unknown) => void;
	signal?: AbortSignal;
	abortListener?: () => void;
	state?: WorkerState;
	timer?: NodeJS.Timeout;
}

type JobKind = "dds" | "tga" | "gfx";

interface WorkerState {
	worker: WorkerInstance;
	inFlight: number;
}

// The guaranteed synchronous fallback. Identical to the original inline decode in getImage; the DDS
// path deliberately keeps `buffer.buffer`/`buffer.byteOffset` so a pooled Node Buffer is read from
// the correct offset.
export function decodeImageToPngSync(
	buffer: Buffer,
	kind: "dds" | "tga",
): DecodedImage {
	let png: PNG;
	if (kind === "dds") {
		png = isPngBuffer(buffer)
			? pngToPng(buffer)
			: ddsToPng(DDS.parse(buffer.buffer as ArrayBuffer, buffer.byteOffset));
	} else {
		png = tgaToPng(buffer);
	}

	const pngBuffer = encodePng(png);
	return { pngBuffer, width: png.width, height: png.height };
}

const pendingJobs = new Map<number, PendingJob>();
let nextJobId = 1;
const workers: WorkerState[] = [];
// Every spawned worker whose thread has not yet exited. A worker that crashes is dropped from
// `workers` on its 'error' event but stays alive until its 'exit' event, so disposal and the test
// teardown look here rather than at the pool to find threads that still need terminating.
const liveWorkers = new Set<WorkerState>();
// Once every worker has failed to spawn or crashed we never respawn; every subsequent decode uses the
// sync fallback (see the brief). In-flight jobs at crash time are rejected.
let workerUnavailable = false;
// "failed" once a worker crashes before any has answered. Its entry file may be missing or broken, and
// a replacement would fail the same way, so none is started until a worker still running answers.
let workerStart: "untried" | "failed" | "proven" = "untried";
// In the bundle __dirname is dist/, next to extension.js, where the imageWorker entry is emitted.
const defaultWorkerPath = path.join(__dirname, "imageWorker.js");
let workerPath = defaultWorkerPath;

// Default cap on concurrent decode workers (the mdHoi4Utilities.imageDecodeWorkers setting, which the
// user can raise or lower). Each worker is a full V8 isolate holding its own PNG buffers, so the pool
// is bounded; it only ever reaches this many under a heavy multi-decode render.
const WORKER_POOL_SIZE = 4;
// Absolute ceiling so a mis-set value can't hand the pool unbounded CPU access.
const MAX_WORKER_POOL_SIZE = 16;

// Clamp the user's imageDecodeWorkers setting into the valid range: at least 1, at most
// MAX_WORKER_POOL_SIZE, defaulting to WORKER_POOL_SIZE when unset. Pure so it is unit-testable.
export function resolveWorkerPoolSize(configured: number | undefined): number {
	return Math.min(
		Math.max(1, configured ?? WORKER_POOL_SIZE),
		MAX_WORKER_POOL_SIZE,
	);
}

// Runtime pool size: the configured cap, clamped to [1, MAX_WORKER_POOL_SIZE]. Read when the pool
// first wants to grow, not when this file loads: the settings are not there to read until the
// extension has handed the host over. Never read on the web build, which has no worker to spawn.
let workerPoolSize: number | undefined;

// A worker wedged inside a CPU-bound decode never answers, so every job is given this long before
// its caller is failed and the worker replaced. Generous because the mod ships full-size map
// textures that legitimately take seconds on a slow machine.
const JOB_TIMEOUT_MS = 30_000;
let jobTimeoutMs = JOB_TIMEOUT_MS;
const TIMEOUT_ERROR_NAME = "ImageDecodeTimeoutError";
const ABORT_ERROR_NAME = "AbortError";

function abortedError(): Error {
	const e = new Error("image decode aborted");
	e.name = ABORT_ERROR_NAME;
	return e;
}

let ensureWorkers: (() => WorkerState[] | null) | null = null;
let spawnWorker: (() => WorkerState | null) | null = null;

if (!IS_WEB_EXT) {
	spawnWorker = function spawnWorkerImpl(): WorkerState | null {
		try {
			const { Worker } =
				require("worker_threads") as typeof import("worker_threads");
			// stderr: true keeps a worker that fails to even load its entry file (e.g. a stale
			// workerPath) from dumping its raw startup error onto the extension host's real stderr;
			// onWorkerError/onWorkerExit already log that same failure through error(), so the
			// redirected stream is just drained and dropped here to avoid a duplicate raw dump.
			const spawned = new Worker(workerPath, { stderr: true });
			spawned.stderr.on("data", () => undefined);
			const state: WorkerState = { worker: spawned, inFlight: 0 };
			spawned.on("message", (response: WorkerResponse) =>
				onWorkerMessage(state, response),
			);
			spawned.on("error", (e: unknown) => onWorkerError(state, e));
			spawned.on("exit", (code: number) => onWorkerExit(state, code));
			workers.push(state);
			liveWorkers.add(state);
			debug("[imagedecoder] spawned image decode worker: " + workerPath);
			return state;
		} catch (e) {
			error(e);
			return null;
		}
	};

	ensureWorkers = function ensureWorkersImpl(): WorkerState[] | null {
		if (workerUnavailable) {
			return null;
		}
		if (workers.length > 0) {
			return workers;
		}
		const first = spawnWorker!();
		if (!first) {
			disableWorker();
			return null;
		}
		return workers;
	};
}

function onWorkerMessage(state: WorkerState, response: WorkerResponse): void {
	workerStart = "proven";
	state.inFlight = Math.max(0, state.inFlight - 1);
	const job = pendingJobs.get(response.id);
	if (job) {
		settleJob(response.id, job);
		if (response.error) {
			job.reject(reviveError(response.error));
		} else {
			job.resolve(response);
		}
	}
	// The worker is free again even when the response had no caller left (it may have aborted).
	dispatchJobs();
}

function onWorkerError(state: WorkerState, e: unknown): void {
	error(e);
	failWorkerJobs(state, e instanceof Error ? e : new Error(String(e)));
	removeWorker(state);
}

function onWorkerExit(state: WorkerState, code: number): void {
	liveWorkers.delete(state);
	// Fail the jobs before the pool is touched: emptying it disables the pool, which rejects
	// whatever is still pending with the generic disposal reason instead of the exit code.
	if (state.inFlight > 0) {
		const reason = new Error(
			"image decode worker exited (code " + code + ") with jobs in flight",
		);
		error(reason);
		failWorkerJobs(state, reason);
	}
	removeWorker(state);
}

// A worker that has not answered within jobTimeoutMs is stuck in a decode and will never answer.
// Its caller is failed, along with every other job queued on that thread, and the thread is dropped
// without disabling the pool, so the next decode spawns a fresh one: one pathological image must
// not cost the whole session its workers.
function onJobTimeout(id: number): void {
	const job = pendingJobs.get(id);
	if (!job || job.state === undefined) {
		return;
	}
	const reason = new Error(
		"image decode timed out after " + jobTimeoutMs + "ms",
	);
	reason.name = TIMEOUT_ERROR_NAME;
	error(reason);
	const state = job.state;
	const idx = workers.indexOf(state);
	if (idx >= 0) {
		workers.splice(idx, 1);
	}
	terminateWorker(state);
	failWorkerJobs(state, reason);
	// The wedged thread is replaced here so queued work starts on a fresh one, its own clock
	// beginning only when it is posted.
	dispatchJobs();
}

function removeWorker(state: WorkerState): void {
	const idx = workers.indexOf(state);
	if (idx >= 0) {
		workers.splice(idx, 1);
	}
	if (workerStart === "untried") {
		workerStart = "failed";
	}
	// Only the pool flag flips here: the worker being removed is crashing on its own and keeps
	// its listeners, so its 'exit' event still reaches onWorkerExit (and liveWorkers) rather
	// than being cut off by disableWorker's terminate.
	if (workers.length === 0) {
		workerUnavailable = true;
	}
	dispatchJobs();
}

function terminateWorker(state: WorkerState): void {
	// The listeners are going away, so the worker's 'exit' event can no longer reach onWorkerExit:
	// the live-thread set is maintained here instead of waiting for an exit that will not be seen.
	liveWorkers.delete(state);
	try {
		state.worker.removeAllListeners();
		void state.worker.terminate();
	} catch (e) {
		// The worker is already gone; nothing to clean up.
	}
}

function disableWorker(): void {
	workerUnavailable = true;
	for (const state of liveWorkers) {
		terminateWorker(state);
	}
	liveWorkers.clear();
	workers.length = 0;
	// Nothing is left to answer them; reject so each caller's await settles and falls back to the
	// sync decode instead of hanging for the rest of the host's life.
	const reason = new Error("image decode worker pool disposed");
	for (const [id, job] of pendingJobs) {
		settleJob(id, job);
		job.reject(reason);
	}
}

function settleJob(id: number, job: PendingJob): void {
	pendingJobs.delete(id);
	if (job.timer !== undefined) {
		clearTimeout(job.timer);
	}
	if (job.signal && job.abortListener) {
		job.signal.removeEventListener("abort", job.abortListener);
	}
}

function failQueuedJobs(reason: Error): void {
	for (const [id, job] of pendingJobs) {
		if (job.state === undefined) {
			settleJob(id, job);
			job.reject(reason);
		}
	}
}

function failWorkerJobs(state: WorkerState, reason: Error): void {
	for (const [id, job] of pendingJobs) {
		if (job.state === state) {
			settleJob(id, job);
			job.reject(reason);
		}
	}
	// The rejected jobs are no longer in flight, so the 'exit' that follows a crash's 'error'
	// event does not report them a second time.
	state.inFlight = 0;
}

function reviveError(info: { message: string; name: string }): Error {
	// Preserve UserError identity so getImage keeps distinguishing user errors from real failures.
	if (info.name === "UserError") {
		return new UserError(info.message);
	}
	const e = new Error(info.message);
	e.name = info.name;
	return e;
}

// A worker that can take a job right now, growing the pool while every worker is busy and the cap
// isn't reached. Null means the job must wait for a slot.
function acquireWorker(): WorkerState | null {
	if (workerUnavailable) {
		return null;
	}
	for (const state of workers) {
		if (state.inFlight === 0) {
			return state;
		}
	}
	if (workerStart === "failed") {
		return null;
	}
	workerPoolSize ??= resolveWorkerPoolSize(getConfiguration().imageDecodeWorkers);
	return workers.length < workerPoolSize ? spawnWorker!() : null;
}

function queueJob(
	buffer: Buffer,
	kind: JobKind,
	signal?: AbortSignal,
	frames?: number,
): Promise<WorkerResponse> {
	return new Promise<WorkerResponse>((resolve, reject) => {
		const id = nextJobId++;
		const job: PendingJob = { buffer, kind, frames, resolve, reject, signal };
		if (signal) {
			job.abortListener = () => {
				// A posted job stays until its worker answers or times out: clearing its timer would
				// leak a wedged worker. Its late answer settles a promise that is already rejected.
				if (job.state === undefined) {
					settleJob(id, job);
				}
				reject(abortedError());
			};
			signal.addEventListener("abort", job.abortListener, { once: true });
		}
		pendingJobs.set(id, job);
		dispatchJobs();
	});
}

// Hands queued requests to free workers in arrival order. The queue holds references to the
// callers' source Buffers; only admitted jobs are copied and transferred, so at most one payload
// per live worker is in flight no matter how large the burst is.
function dispatchJobs(): void {
	for (const [id, job] of pendingJobs) {
		if (job.state !== undefined) {
			continue;
		}
		const state = acquireWorker();
		if (!state) {
			// With no worker left nothing will take the queue: fail it so each caller falls back
			// to the sync decode instead of waiting forever.
			if (workers.length === 0) {
				failQueuedJobs(new Error("no image decode worker available"));
			}
			return;
		}
		postToWorker(id, job, state);
	}
}

function postToWorker(id: number, job: PendingJob, state: WorkerState): void {
	try {
		// Copy into a private ArrayBuffer before transferring: the source Buffer is shared and
		// cached in fileContentCache, so it must never be detached. The copy is the only cost
		// paid on the main thread; the heavy decode and PNG encode run in the worker.
		const buffer = job.buffer;
		const payload = buffer.buffer.slice(
			buffer.byteOffset,
			buffer.byteOffset + buffer.byteLength,
		) as ArrayBuffer;
		state.inFlight++;
		state.worker.postMessage({ id, kind: job.kind, buffer: payload, frames: job.frames }, [payload]);
	} catch (e) {
		state.inFlight = Math.max(0, state.inFlight - 1);
		settleJob(id, job);
		job.reject(e);
		return;
	}
	job.state = state;
	// The stuck-worker clock starts only at the post: time spent waiting for a free worker is not
	// being stuck. unref: a pending decode must not keep the host process alive on its own.
	job.timer = setTimeout(() => onJobTimeout(id), jobTimeoutMs);
	job.timer.unref();
}

// Settles once the previous host decode is done and the event loop has had a turn since.
let hostDecodes: Promise<void> = Promise.resolve();

// A burst of finished file reads would otherwise decode back to back without the host getting a turn.
// The web build always decodes here, so it is paced the same way.
function decodeOnHost(
	buffer: Buffer,
	kind: "dds" | "tga",
	signal?: AbortSignal,
): Promise<DecodedImage> {
	const decoded = hostDecodes.then(() => {
		if (signal?.aborted) {
			throw abortedError();
		}
		return decodeImageToPngSync(buffer, kind);
	});
	hostDecodes = decoded.then(yieldToEventLoop, yieldToEventLoop);
	return decoded;
}

export async function decodeImageToPng(
	buffer: Buffer,
	kind: "dds" | "tga",
	signal?: AbortSignal,
): Promise<DecodedImage> {
	if (signal?.aborted) {
		throw abortedError();
	}
	if (!IS_WEB_EXT) {
		const pool = ensureWorkers ? ensureWorkers() : null;
		if (pool && pool.length > 0) {
			try {
				const response = await queueJob(buffer, kind, signal);
				if (!response.png) {
					throw new Error("image decode worker returned an empty response");
				}
				// Buffer.from(ArrayBuffer) wraps the transferred buffer without copying.
				return {
					pngBuffer: Buffer.from(response.png),
					width: response.width ?? 0,
					height: response.height ?? 0,
				};
			} catch (e) {
				// Bad input, a cancellation and a timed-out decode must not be retried on the
				// extension host.
				if (
					e instanceof UserError ||
					(e instanceof Error &&
						(e.name === TIMEOUT_ERROR_NAME || e.name === ABORT_ERROR_NAME))
				) {
					throw e;
				}
				// `new Worker` reports a missing entry file asynchronously, so a pool that can never
				// work still looks spawned; without this the whole first render decodes to nothing and
				// getImage caches that undefined for the image cache's full life.
				error(e);
				return decodeOnHost(buffer, kind, signal);
			}
		}
	}

	return decodeOnHost(buffer, kind, signal);
}

// Cuts a strip PNG into `frames` frame PNGs on a worker, so the host never decodes the strip.
// Undefined when no worker can take it (the web build, or a pool that was given up on): the caller
// then cuts frames on the host as they are asked for.
export async function cutFramesOffHost(
	pngBuffer: Buffer,
	frames: number,
): Promise<Buffer[] | undefined> {
	if (IS_WEB_EXT) {
		return undefined;
	}
	const pool = ensureWorkers ? ensureWorkers() : null;
	if (!pool || pool.length === 0) {
		return undefined;
	}
	try {
		const response = await queueJob(pngBuffer, "dds", undefined, frames);
		return response.frames?.length === frames
			? response.frames.map((frame) => Buffer.from(frame))
			: undefined;
	} catch (e) {
		if (!(e instanceof UserError)) {
			error(e);
		}
		return undefined;
	}
}

// Parsing takes about 70 ms a megabyte, so a smaller file blocks the host for under 20 ms.
const GFX_OFF_HOST_BYTES = 256 * 1024;

// Reads the sprites out of a large .gfx file on a worker, so it does not block the host while it
// parses. Undefined for a small file, when no worker can take it, or when the file does not parse:
// the caller then parses it on the host, which reports a parse error the usual way.
export async function parseGfxOffHost(
	content: Buffer | string,
): Promise<(SpriteType | CorneredTileSpriteType)[] | undefined> {
	if (IS_WEB_EXT || content.length < GFX_OFF_HOST_BYTES) {
		return undefined;
	}
	const pool = ensureWorkers ? ensureWorkers() : null;
	if (!pool || pool.length === 0) {
		return undefined;
	}
	try {
		return (await queueJob(typeof content === "string" ? Buffer.from(content) : content, "gfx")).sprites;
	} catch (e) {
		if (!(e instanceof UserError)) {
			error(e);
		}
		return undefined;
	}
}

// The pool holds up to imageDecodeWorkers threads for the life of the extension host and nothing
// else releases them, so activate() disposes it on shutdown.
export function disposeImageDecodeWorkers(): void {
	disableWorker();
}

// Test-only: point the decoder at a specific compiled worker file and reset worker state so the next
// decode spawns fresh. Production resolves the worker next to the bundle (workerPath above).
export function _setImageWorkerPathForTest(newPath: string): void {
	workerPath = newPath;
	workerUnavailable = false;
	workerStart = "untried";
	workerPoolSize = undefined;
	workers.length = 0;
	pendingJobs.clear();
	nextJobId = 1;
}

// Test-only: undo _setImageWorkerPathForTest, restoring both the production-default worker path
// (see defaultWorkerPath above) and the disabled pool every other test in the suite expects by
// default. Without this, a test that points the decoder at a real compiled worker would leave the
// pool armed with a path that doesn't exist outside its own outDir, so the next test to decode an
// image anywhere in the suite would spawn (and crash) a worker it never asked for.
export function _resetImageWorkerPathForTest(): void {
	workerPath = defaultWorkerPath;
	workerUnavailable = true;
	jobTimeoutMs = JOB_TIMEOUT_MS;
}

// Test-only: shorten the per-job timeout so a wedged-worker test does not wait the real 30s.
export function _setImageJobTimeoutForTest(ms: number): void {
	jobTimeoutMs = ms;
}

// Test-only: whether the pool has been given up on, so a test can tell an evicted worker (pool
// regrows) from a disabled pool (every later decode is synchronous).
export function _isWorkerPoolDisabledForTest(): boolean {
	return workerUnavailable;
}

// Test-only: terminate every spawned worker so the test process can settle between cases. It
// drains liveWorkers rather than the pool because a worker that crashed on startup has already
// left the pool but may not have exited yet; terminate() resolves on its 'exit', so nothing of
// its shutdown (in particular its exit handler's logging) can land after this returns.
export async function _terminateImageWorkerForTest(): Promise<void> {
	const dead = Array.from(liveWorkers);
	liveWorkers.clear();
	workers.length = 0;
	workerUnavailable = false;
	for (const state of dead) {
		state.worker.removeAllListeners();
		await state.worker.terminate();
	}
}

// Test-only: current pool size, so a test can assert the pool grew under a decode burst.
export function _getWorkerCountForTest(): number {
	return workers.length;
}

// Test-only: spawned workers whose thread has not exited yet, pool members or not.
export function _getLiveWorkerCountForTest(): number {
	return liveWorkers.size;
}
