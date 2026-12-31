import * as assert from "assert";
import { mock } from "node:test";
import { Commands } from "../../../constants";
import { CancelledError } from "../../../util/common";
import {
	__resetIndexProgressForTests,
	createIndexBuilder,
	isIndexingStopped,
	onDidResumeIndexing,
	registerIndexStatusCommand,
	resumeIndexing,
	withIndexProgress,
} from "../../../util/indexBuild";
import { Logger } from "../../../util/logger";
import { deferred, settle } from "../async";
import { handOver } from "../host";

// What pressing Cancel on the indexing notification does to the builds under it and to the ones
// after it. How a build reports its progress is in the older src/test/indexBuild.test.ts.
describe("util/indexBuild after a Cancel", () => {
	let notifications: { isCancellationRequested: boolean }[];
	let shown: string[];
	let showStatus: () => void;
	let resumed: number;
	let listening: { dispose(): void };

	beforeEach(() => {
		mock.timers.enable({ apis: ["setTimeout"] });
		notifications = [];
		shown = [];
		resumed = 0;
		handOver({
			ProgressLocation: { Notification: 15 },
			window: {
				withProgress: ((_options: unknown, task: (progress: unknown, token: unknown) => unknown) => {
					const token = { isCancellationRequested: false };
					notifications.push(token);
					return task({ report: () => undefined }, token);
				}) as never,
				showInformationMessage: (async (message: string) => { shown.push(message); }) as never,
			},
			// For the previews that tests before this one left open.
			workspace: { textDocuments: [] },
			commands: {
				registerCommand: ((id: string, handler: () => void) => {
					assert.strictEqual(id, Commands.ShowIndexStatus);
					showStatus = handler;
					return { dispose: () => undefined };
				}) as never,
			},
		});
		listening = onDidResumeIndexing(() => { resumed++; });
	});

	afterEach(() => {
		listening.dispose();
		__resetIndexProgressForTests();
		mock.restoreAll();
		mock.timers.reset();
	});

	function cancel(): void {
		notifications.at(-1)!.isCancellationRequested = true;
	}

	/** A build that stops where it is once the notification is cancelled and `stopped` lets it. */
	function build(stopped: Promise<void>): Promise<void> {
		return withIndexProgress("Building...", async (progress) => {
			await stopped;
			if (progress.token.isCancellationRequested) {
				throw new CancelledError();
			}
		});
	}

	async function cancelledBuild(): Promise<void> {
		const stopped = deferred();
		const running = assert.rejects(build(stopped.promise), CancelledError);
		await settle();
		cancel();
		stopped.resolve();
		await running;
	}

	it("starts no build, and so brings back no notification, until indexing is asked for again", async () => {
		await cancelledBuild();
		assert.strictEqual(isIndexingStopped(), true);
		await assert.rejects(build(Promise.resolve()), CancelledError);
		assert.strictEqual(notifications.length, 1);

		resumeIndexing();
		assert.strictEqual(isIndexingStopped(), false);
		assert.strictEqual(resumed, 1);
		await build(Promise.resolve());
		assert.strictEqual(notifications.length, 2);
	});

	it("starts none for a build that arrives just as the cancelled one leaves", async () => {
		let late: Promise<void> | undefined;
		await assert.rejects(withIndexProgress("Building...", () => {
			cancel();
			queueMicrotask(() => { late = withIndexProgress("Building...", () => Promise.resolve()); });
			return Promise.reject(new CancelledError());
		}), CancelledError);
		assert.ok(late);
		await assert.rejects(late, CancelledError);
		assert.strictEqual(notifications.length, 1);
	});

	it("waits for every cancelled build to stop before it starts others", async () => {
		const first = deferred();
		const second = deferred();
		const builds = Promise.allSettled([build(first.promise), build(second.promise)]);
		await settle();
		cancel();
		first.resolve();
		await settle();

		resumeIndexing();
		assert.strictEqual(isIndexingStopped(), true);
		assert.strictEqual(resumed, 0);

		second.resolve();
		await builds;
		assert.strictEqual(resumed, 0);
		mock.timers.tick(0);
		assert.strictEqual(isIndexingStopped(), false);
		assert.strictEqual(resumed, 1);
	});

	it("ends only the Cancel it was asked to end, not the next one", async () => {
		const stopped = deferred();
		const running = assert.rejects(build(stopped.promise), CancelledError);
		await settle();
		cancel();
		resumeIndexing();
		stopped.resolve();
		await running;
		mock.timers.tick(0);
		assert.strictEqual(isIndexingStopped(), false);

		await cancelledBuild();
		mock.timers.tick(0);
		assert.strictEqual(isIndexingStopped(), true);
	});

	it("says nothing to anyone when there is nothing to end", async () => {
		await build(Promise.resolve());
		resumeIndexing();
		mock.timers.tick(0);
		assert.strictEqual(resumed, 0);
	});

	it("is not reported as an error", async () => {
		const lines: string[] = [];
		mock.method(Logger, "info", (line: string) => { lines.push(`info ${line}`); });
		mock.method(Logger, "error", (line: string) => { lines.push(`error ${line}`); });
		const stopped = deferred();
		const builder = createIndexBuilder({ name: "test", message: "Building...", build: async (progress) => {
			await stopped.promise;
			assert.ok(progress.token.isCancellationRequested);
			throw new CancelledError();
		} });
		const running = assert.rejects(builder.ensureBuilt(), CancelledError);
		await settle();
		cancel();
		stopped.resolve();
		await running;
		await settle();
		assert.deepStrictEqual(lines, ["info [Index] test: build started", "info [Index] test: build canceled"]);
	});

	it("is what Show Index Status tells until indexing is asked for again", async () => {
		mock.method(Logger, "info", () => undefined);
		registerIndexStatusCommand();
		showStatus();
		await cancelledBuild();
		showStatus();
		resumeIndexing();
		showStatus();
		assert.deepStrictEqual(shown, [
			"No index build is running.",
			"Indexing was canceled. Open a preview to start it again.",
			"No index build is running.",
		]);
	});
});
