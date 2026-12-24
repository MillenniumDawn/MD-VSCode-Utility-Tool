import * as assert from "assert";
import { EventEmitter } from "events";
import { mock } from "node:test";
import * as path from "path";
import { PNG } from "pngjs";
import { UserError } from "../../../../util/common";
import { DDS } from "../../../../util/image/dds";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { getSpriteTypes } from "../../../../hoiformat/spritetype";
import * as decoder from "../../../../util/image/imagedecoder";
import { handOver } from "../../host";
import { makeDds } from "../../dds";
// These exports are the synchronous decoder's conversion boundary; workers load their own copy.
const converters = require("../../../../util/image/converter") as typeof import("../../../../util/image/converter");
// The decoder reads `Worker` off this module each time it spawns, so a test can swap it.
const threads = require("worker_threads") as typeof import("worker_threads");

const SCRIPTED_WIDTH = 7;

// A worker that takes every job and answers only when the test says so.
class ScriptedWorker extends EventEmitter {
	static instances: ScriptedWorker[] = [];
	readonly stderr = new EventEmitter();
	readonly posted: { id: number }[] = [];
	failNextPost = false;
	constructor() {
		super();
		ScriptedWorker.instances.push(this);
	}
	postMessage(request: { id: number }): void {
		if (this.failNextPost) {
			this.failNextPost = false;
			throw new Error("postMessage failed");
		}
		this.posted.push(request);
	}
	answer(): void {
		const request = this.posted.shift();
		assert.ok(request, "the worker was handed no job to answer");
		this.emit("message", { id: request.id, png: new ArrayBuffer(1), width: SCRIPTED_WIDTH, height: 1 });
	}
	terminate(): Promise<number> {
		return Promise.resolve(0);
	}
}

describe("util/image/imagedecoder fallback", () => {
	let syncCalls: string[];
	let logged: unknown[][];
	let restore: () => void;
	const realWorker = path.resolve(__dirname, "../../../../util/image/imageWorker.js");
	const tga = Buffer.alloc(18 + 4 * 4 * 4, 0x7f);
	tga.fill(0, 0, 18);
	tga[2] = 2;
	tga.writeUInt16LE(4, 12);
	tga.writeUInt16LE(4, 14);
	tga[16] = 32;

	beforeEach(() => {
		handOver({
			workspace: { getConfiguration: () => ({ imageDecodeWorkers: 1 }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
		});
		decoder._setImageWorkerPathForTest(realWorker);
		syncCalls = [];
		logged = [];
		const originalError = console.error;
		console.error = (...args: unknown[]) => logged.push(args);
		const originals = { ...converters };
		const originalParse = DDS.parse;
		DDS.parse = (...args) => {
			syncCalls.push("dds");
			return originalParse(...args);
		};
		converters.tgaToPng = (...args) => {
			syncCalls.push("tga");
			return originals.tgaToPng(...args);
		};
		converters.pngToPng = (...args) => {
			syncCalls.push("png");
			return originals.pngToPng(...args);
		};
		restore = () => {
			DDS.parse = originalParse;
			converters.tgaToPng = originals.tgaToPng;
			converters.pngToPng = originals.pngToPng;
			console.error = originalError;
		};
	});

	afterEach(async () => {
		try {
			await decoder._terminateImageWorkerForTest();
			decoder._resetImageWorkerPathForTest();
		} finally {
			restore();
		}
	});

	const oversizedPng = Buffer.alloc(24);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversizedPng);
	oversizedPng.write("IHDR", 12);
	oversizedPng.writeUInt32BE(16_385, 16);
	oversizedPng.writeUInt32BE(1, 20);
	const unsupportedTga = Buffer.from(tga);
	unsupportedTga[2] = 99;

	for (const [label, input, kind, message] of [
		["truncated DDS", Buffer.alloc(8), "dds", /truncated/],
		["truncated TGA", Buffer.alloc(8), "tga", /truncated/],
		["unsupported TGA", unsupportedTga, "tga", /Unsupported tga/],
		["oversized PNG", oversizedPng, "dds", /exceeds the supported maximum/],
		["corrupt PNG", oversizedPng.subarray(0, 16), "dds", /Unsupported png/],
	] as const) {
		it(`does not retry or log a worker UserError for ${label}`, async () => {
			await assert.rejects(decoder.decodeImageToPng(input, kind),
				(e: unknown) => e instanceof UserError && message.test(e.message));
			assert.deepStrictEqual(syncCalls, []);
			assert.deepStrictEqual(logged, []);
			assert.strictEqual(decoder._getWorkerCountForTest(), 1);
			assert.strictEqual((await decoder.decodeImageToPng(tga, "tga")).width, 4);
			assert.deepStrictEqual(syncCalls, []);
			assert.strictEqual(decoder._getLiveWorkerCountForTest(), decoder._getWorkerCountForTest());
		});
	}

	it("fails only the bad inputs of a queued batch, without retrying or logging", async () => {
		const results = await Promise.allSettled([
			decoder.decodeImageToPng(oversizedPng, "dds"),
			decoder.decodeImageToPng(tga, "tga"),
			decoder.decodeImageToPng(unsupportedTga, "tga"),
			decoder.decodeImageToPng(tga, "tga"),
		]);
		assert.deepStrictEqual(
			results.map((r) => r.status === "fulfilled" ? r.value.width : r.reason instanceof UserError),
			[true, 4, true, 4],
		);
		assert.deepStrictEqual(syncCalls, []);
		assert.deepStrictEqual(logged, []);
		assert.strictEqual(decoder._getWorkerCountForTest(), 1);
	});

	it("retries once synchronously for a genuine worker startup failure", async () => {
		decoder._setImageWorkerPathForTest(path.join(__dirname, "missing-worker.js"));
		const result = await decoder.decodeImageToPng(tga, "tga");
		assert.deepStrictEqual(syncCalls, ["tga"]);
		assert.strictEqual(result.width, 4);
		assert.strictEqual(PNG.sync.read(result.pngBuffer).height, 4);
		assert.ok(logged.length > 0);
		assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), true);
		await decoder.decodeImageToPng(tga, "tga");
		assert.deepStrictEqual(syncCalls, ["tga", "tga"]);
	});

	it("never retries queued timeouts and can decode again with a fresh worker", async function () {
		// Each posted hang times out and hands the queue to a replacement worker, one at a time.
		this.timeout(20000);
		decoder._setImageWorkerPathForTest(path.resolve(__dirname, "../../../hangingImageWorker.js"));
		decoder._setImageJobTimeoutForTest(50);
		const results = await Promise.allSettled(Array.from({ length: 16 }, () => decoder.decodeImageToPng(tga, "tga")));
		for (const result of results) {
			assert.strictEqual(result.status, "rejected");
			if (result.status === "rejected") {
				assert.ok(result.reason instanceof Error);
				assert.strictEqual(result.reason.name, "ImageDecodeTimeoutError");
				assert.match(result.reason.message, /timed out/);
			}
		}
		assert.deepStrictEqual(syncCalls, []);
		assert.strictEqual(decoder._getWorkerCountForTest(), 0);
		assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), false);
		decoder._setImageWorkerPathForTest(realWorker);
		decoder._setImageJobTimeoutForTest(30_000);
		assert.strictEqual((await decoder.decodeImageToPng(tga, "tga")).width, 4);
		assert.deepStrictEqual(syncCalls, []);
	});

	it("preserves concurrent valid DDS/TGA/PNG bytes and pooled source buffers", async () => {
		const png = PNG.sync.write(new PNG({ width: 7, height: 3 }));
		const inputs = [
			{ buffer: makeDds({ width: 8, height: 8, data: 8 * 8 * 4 }), kind: "dds" },
			{ buffer: tga, kind: "tga" },
			{ buffer: png, kind: "dds" },
		] as const;
		const pooled = inputs.map(({ buffer, kind }) => {
			const backing = Buffer.allocUnsafe(buffer.length + 12);
			buffer.copy(backing, 8);
			return { buffer: backing.subarray(8, 8 + buffer.length), kind };
		});
		const copies = pooled.map(({ buffer }) => Buffer.from(buffer));
		const expected = pooled.map(({ buffer, kind }) => decoder.decodeImageToPngSync(buffer, kind));
		assert.deepStrictEqual(syncCalls, ["dds", "tga", "png"]);
		syncCalls.length = 0;
		const results = await Promise.all(pooled.map(({ buffer, kind }) => decoder.decodeImageToPng(buffer, kind)));
		assert.deepStrictEqual(results, expected);
		pooled.forEach(({ buffer }, i) => assert.deepStrictEqual(buffer, copies[i]));
		assert.deepStrictEqual(syncCalls, []);
	});

	it("cuts a strip into frames on the worker, byte for byte as the host would", async () => {
		const strip = new PNG({ width: 9, height: 2 });
		strip.data.forEach((_, i) => (strip.data[i] = i % 251));
		const stripBuffer = PNG.sync.write(strip);
		const decoded = PNG.sync.read(stripBuffer);
		const expected = [0, 1, 2].map((i) => converters.cutFrame(decoded, i, 3));

		assert.deepStrictEqual(await decoder.cutFramesOffHost(stripBuffer, 3), expected);
		assert.deepStrictEqual(syncCalls, []);
	});

	// Large enough that the decoder hands it to a worker.
	const gfxPadding = "#" + "x".repeat(300 * 1024) + "\n";

	it("reads a large .gfx file's sprites on the worker as the host would", async () => {
		const gfx = Buffer.from([
			gfxPadding + "spriteTypes = {",
			"\tspriteType = { name = \"GFX_a\" texturefile = \"gfx/a.dds\" noOfFrames = 2 }",
			"\tcorneredTileSpriteType = { name = GFX_b texturefile = gfx/b.dds size = { x = 4 y = 5 } borderSize = { x = 1 y = 1 } }",
			"",
		].join("\n"));
		const expected = getSpriteTypes(parseHoi4File(gfx.toString(), "", { closeBlocksAtEof: true }));

		assert.deepStrictEqual(await decoder.parseGfxOffHost(gfx), expected);
		assert.deepStrictEqual(expected.map((sprite) => sprite.name), ["GFX_a", "GFX_b"]);
	});

	it("leaves a .gfx file that does not parse to the host", async () => {
		assert.strictEqual(await decoder.parseGfxOffHost(gfxPadding + "spriteTypes = { } }"), undefined);
	});

	it("leaves a small .gfx file to the host", async () => {
		assert.strictEqual(await decoder.parseGfxOffHost("spriteTypes = { spriteType = { name = GFX_a texturefile = a.dds } }"), undefined);
	});

	it("leaves the frames to the host when no worker can cut them", async () => {
		decoder._resetImageWorkerPathForTest();
		const strip = PNG.sync.write(new PNG({ width: 4, height: 1 }));
		assert.strictEqual(await decoder.cutFramesOffHost(strip, 2), undefined);
	});

	it("leaves a .gfx file to the host when no worker can read it", async () => {
		decoder._resetImageWorkerPathForTest();
		assert.strictEqual(await decoder.parseGfxOffHost(gfxPadding + "spriteTypes = { }"), undefined);
	});

	describe("on the host, after the pool is given up on", () => {
		beforeEach(() => decoder._resetImageWorkerPathForTest());

		it("decodes in order, and one failure reaches its caller without stopping the rest", async () => {
			const settled: number[] = [];
			const results = await Promise.allSettled(
				[tga, unsupportedTga, tga].map((input, i) =>
					decoder.decodeImageToPng(input, "tga").finally(() => settled.push(i))),
			);
			assert.deepStrictEqual(settled, [0, 1, 2]);
			assert.deepStrictEqual(
				results.map((r) => r.status === "fulfilled" ? r.value : r.reason instanceof UserError),
				[decoder.decodeImageToPngSync(tga, "tga"), true, decoder.decodeImageToPngSync(tga, "tga")],
			);
		});

		it("rejects a decode aborted while it waits, without decoding it", async () => {
			const controller = new AbortController();
			const first = decoder.decodeImageToPng(tga, "tga");
			const aborted = assert.rejects(
				decoder.decodeImageToPng(tga, "tga", controller.signal),
				(e: unknown) => e instanceof Error && e.name === "AbortError",
			);
			const last = decoder.decodeImageToPng(tga, "tga");
			controller.abort();
			await aborted;
			assert.deepStrictEqual((await Promise.all([first, last])).map((r) => r.width), [4, 4]);
			assert.deepStrictEqual(syncCalls, ["tga", "tga"]);
		});
	});

	for (const [label, givenUp] of [
		["when the pool is already given up on", true],
		["when a worker dies with decodes queued", false],
	] as const) {
		it(`lets a timer run between host decodes ${label}`, async () => {
			const originalWorker = threads.Worker;
			threads.Worker = ScriptedWorker as unknown as typeof threads.Worker;
			ScriptedWorker.instances = [];
			const events: string[] = [];
			const counted = converters.tgaToPng;
			converters.tgaToPng = (...args) => {
				if (events.length === 0) {
					setTimeout(() => events.push("timer"), 0);
				}
				events.push("decode");
				// The timer must be due by the next turn, however fast this picture decodes.
				const until = performance.now() + 3;
				while (performance.now() < until) {
					// spin
				}
				return counted(...args);
			};
			try {
				if (givenUp) {
					decoder._resetImageWorkerPathForTest();
				}
				const jobs = [1, 2, 3].map(() => decoder.decodeImageToPng(tga, "tga"));
				ScriptedWorker.instances[0]?.emit("exit", 1);
				await Promise.all(jobs);
				assert.deepStrictEqual(events, ["decode", "timer", "decode", "decode"]);
			} finally {
				threads.Worker = originalWorker;
			}
		});
	}

	describe("with scripted workers", () => {
		let realWorker: typeof threads.Worker;

		beforeEach(() => {
			ScriptedWorker.instances = [];
			realWorker = threads.Worker;
			threads.Worker = ScriptedWorker as unknown as typeof threads.Worker;
		});

		afterEach(() => {
			mock.timers.reset();
			threads.Worker = realWorker;
		});

		it("falls back for every job in flight when a worker exits without an error first", async () => {
			const pending = Promise.all([1, 2, 3].map(() => decoder.decodeImageToPng(tga, "tga")));
			ScriptedWorker.instances[0].emit("exit", 1);
			assert.deepStrictEqual((await pending).map((r) => r.width), [4, 4, 4]);
			assert.deepStrictEqual(syncCalls, ["tga", "tga", "tga"]);
			assert.ok(logged.length > 0);
			assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), true);
			assert.strictEqual(decoder._getWorkerCountForTest(), 0);
		});

		it("falls back only for a job the worker cannot be handed, and keeps serving the pool", async () => {
			const first = decoder.decodeImageToPng(tga, "tga");
			const worker = ScriptedWorker.instances[0];
			worker.failNextPost = true;
			const second = decoder.decodeImageToPng(tga, "tga");
			const third = decoder.decodeImageToPng(tga, "tga");
			// Only the first request reaches a worker while it is busy; the burst waits for a slot.
			assert.strictEqual(worker.posted.length, 1);
			worker.answer();
			worker.answer();
			assert.deepStrictEqual(
				(await Promise.all([first, second, third])).map((r) => r.width),
				[SCRIPTED_WIDTH, 4, SCRIPTED_WIDTH],
			);
			assert.deepStrictEqual(syncCalls, ["tga"]);
			assert.ok(logged.length > 0);
			assert.strictEqual(decoder._getWorkerCountForTest(), 1);
			assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), false);
			const fourth = decoder.decodeImageToPng(tga, "tga");
			worker.answer();
			assert.strictEqual((await fourth).width, SCRIPTED_WIDTH);
		});

		it("starts no replacement for a worker that fails before any worker has answered", async () => {
			handOver({
				workspace: { getConfiguration: () => ({ imageDecodeWorkers: 4 }) },
				window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
			});
			// `new Worker` reports a missing entry file later, through 'error', and every worker then
			// fails the same way.
			const jobs = Array.from({ length: 16 }, () => decoder.decodeImageToPng(tga, "tga"));
			for (let failed = 0; failed < ScriptedWorker.instances.length; failed++) {
				const worker = ScriptedWorker.instances[failed];
				worker.emit("error", new Error("Cannot find module imageWorker.js"));
				worker.emit("exit", 1);
			}
			assert.deepStrictEqual((await Promise.all(jobs)).map((r) => r.width), Array(16).fill(4));
			assert.strictEqual(ScriptedWorker.instances.length, 4);
			assert.strictEqual(syncCalls.length, 16);
			assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), true);
		});

		it("keeps the workers still running when one fails before any has answered", async () => {
			handOver({
				workspace: { getConfiguration: () => ({ imageDecodeWorkers: 2 }) },
				window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
			});
			const [first, second, third] = [1, 2, 3].map(() => decoder.decodeImageToPng(tga, "tga"));
			const [crashing, healthy] = ScriptedWorker.instances;
			crashing.emit("error", new Error("worker crashed"));
			assert.strictEqual((await first).width, 4);
			assert.strictEqual(ScriptedWorker.instances.length, 2, "no replacement until a worker answers");
			healthy.answer();
			assert.strictEqual((await second).width, SCRIPTED_WIDTH);
			// The third job is on the healthy worker, so the next one starts the replacement.
			const fourth = decoder.decodeImageToPng(tga, "tga");
			assert.strictEqual(ScriptedWorker.instances.length, 3);
			healthy.answer();
			ScriptedWorker.instances[2].answer();
			assert.deepStrictEqual((await Promise.all([third, fourth])).map((r) => r.width), [SCRIPTED_WIDTH, SCRIPTED_WIDTH]);
			assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), false);
		});

		it("replaces a worker that fails after the pool has decoded a picture", async () => {
			handOver({
				workspace: { getConfiguration: () => ({ imageDecodeWorkers: 2 }) },
				window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
			});
			const [first, second, third] = [1, 2, 3].map(() => decoder.decodeImageToPng(tga, "tga"));
			const [healthy, crashing] = ScriptedWorker.instances;
			healthy.answer();
			assert.strictEqual((await first).width, SCRIPTED_WIDTH);
			crashing.emit("error", new Error("worker crashed"));
			assert.strictEqual((await second).width, 4);
			assert.strictEqual(decoder._isWorkerPoolDisabledForTest(), false);
			// The third job is on the healthy worker, so the next one starts a replacement.
			const fourth = decoder.decodeImageToPng(tga, "tga");
			assert.strictEqual(ScriptedWorker.instances.length, 3);
			healthy.answer();
			ScriptedWorker.instances[2].answer();
			assert.deepStrictEqual((await Promise.all([third, fourth])).map((r) => r.width), [SCRIPTED_WIDTH, SCRIPTED_WIDTH]);
		});

		it("copies and transfers a burst only up to the live worker pool size", async () => {
			handOver({
				workspace: { getConfiguration: () => ({ imageDecodeWorkers: 2 }) },
				window: { createOutputChannel: () => ({ appendLine: () => undefined }) },
			});
			const jobs = Array.from({ length: 6 }, () => decoder.decodeImageToPng(tga, "tga"));
			const pool = ScriptedWorker.instances;
			assert.strictEqual(pool.length, 2);
			// The whole burst is queued, but only one payload per live worker has been transferred.
			assert.deepStrictEqual(pool.map((w) => w.posted.length), [1, 1]);
			pool[0].answer();
			assert.deepStrictEqual(pool.map((w) => w.posted.length), [1, 1]);
			pool[1].answer();
			pool[0].answer();
			pool[1].answer();
			pool[0].answer();
			pool[1].answer();
			assert.deepStrictEqual(
				(await Promise.all(jobs)).map((r) => r.width),
				[SCRIPTED_WIDTH, SCRIPTED_WIDTH, SCRIPTED_WIDTH, SCRIPTED_WIDTH, SCRIPTED_WIDTH, SCRIPTED_WIDTH],
			);
			assert.deepStrictEqual(syncCalls, []);
		});

		it("aborting a posted decode still frees a stuck worker for the job waiting behind it", async () => {
			mock.timers.enable({ apis: ["setTimeout"] });
			decoder._setImageJobTimeoutForTest(40);
			const controller = new AbortController();
			const posted = decoder.decodeImageToPng(tga, "tga", controller.signal);
			const waiting = decoder.decodeImageToPng(tga, "tga");
			const firstWorker = ScriptedWorker.instances[0];
			assert.strictEqual(firstWorker.posted.length, 1);
			const postedSettled = assert.rejects(
				posted,
				(e: unknown) => e instanceof Error && e.name === "AbortError",
			);
			controller.abort();
			await postedSettled;
			assert.strictEqual(firstWorker.posted.length, 1);
			assert.deepStrictEqual(syncCalls, []);
			assert.strictEqual(ScriptedWorker.instances.length, 1);
			mock.timers.tick(40);
			assert.strictEqual(ScriptedWorker.instances.length, 2);
			ScriptedWorker.instances[1]!.answer();
			assert.strictEqual((await waiting).width, SCRIPTED_WIDTH);
			assert.deepStrictEqual(syncCalls, []);
		});

		it("never posts a decode whose caller aborted before asking", async () => {
			await assert.rejects(
				decoder.decodeImageToPng(tga, "tga", AbortSignal.abort()),
				(e: unknown) => e instanceof Error && e.name === "AbortError",
			);
			assert.deepStrictEqual(ScriptedWorker.instances, []);
			assert.deepStrictEqual(syncCalls, []);
		});

		it("aborting a queued decode rejects only that caller and never transfers it", async () => {
			const first = decoder.decodeImageToPng(tga, "tga");
			const controller = new AbortController();
			const second = decoder.decodeImageToPng(tga, "tga", controller.signal);
			const worker = ScriptedWorker.instances[0];
			assert.strictEqual(worker.posted.length, 1);
			const secondSettled = assert.rejects(
				second,
				(e: unknown) => e instanceof Error && e.name === "AbortError",
			);
			controller.abort();
			await secondSettled;
			assert.strictEqual(worker.posted.length, 1);
			assert.deepStrictEqual(syncCalls, []);
			worker.answer();
			assert.strictEqual((await first).width, SCRIPTED_WIDTH);
			assert.deepStrictEqual(syncCalls, []);
		});

		it("a decode waiting behind a healthy worker is never reported stuck", async () => {
			mock.timers.enable({ apis: ["setTimeout"] });
			decoder._setImageJobTimeoutForTest(600);
			const jobs = [1, 2, 3].map(() => decoder.decodeImageToPng(tga, "tga"));
			const worker = ScriptedWorker.instances[0];
			// Each answer comes after the short timeout would have fired for the job still queued.
			for (let i = 0; i < 3; i++) {
				mock.timers.tick(350);
				worker.answer();
			}
			assert.deepStrictEqual(
				(await Promise.all(jobs)).map((r) => r.width),
				[SCRIPTED_WIDTH, SCRIPTED_WIDTH, SCRIPTED_WIDTH],
			);
			assert.deepStrictEqual(logged, []);
		});
	});
});
