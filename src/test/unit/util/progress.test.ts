import * as assert from "assert";
import { settle } from "../async";
import { handOver } from "../host";
import { withCancellableProgress } from "../../../util/progress";

// Issue #870. The host opens the notification, so the wrapper can only start the work once it has
// the report and token. A host that fails, or that finishes without them, used to leave the wrapper
// waiting for news that could not come: the scan or focus tree audit behind it never ran.
describe("util/progress withCancellableProgress", () => {
	interface Opened {
		title?: string;
		cancellable?: boolean;
		closed: boolean;
		messages: (string | undefined)[];
	}

	// An editor that starts the notification the way the real one does: it hands the work a report
	// and a token, and closes the notification once the promise the work returned settles.
	function openNotification(): Opened {
		const opened: Opened = { closed: false, messages: [] };
		handOver({
			ProgressLocation: { Notification: 15 },
			window: {
				withProgress: (
					options: { title?: string; cancellable?: boolean },
					task: (progress: unknown, token: unknown) => unknown,
				) => {
					opened.title = options.title;
					opened.cancellable = options.cancellable;
					const running = task(
						{ report: (value: { message?: string }) => opened.messages.push(value.message) },
						{
							isCancellationRequested: false,
							onCancellationRequested: () => ({ dispose: () => undefined }),
						},
					);
					return Promise.resolve(running).then(() => {
						opened.closed = true;
					});
				},
			},
		});
		return opened;
	}

	it("runs the work and closes the notification once it finishes", async () => {
		const opened = openNotification();

		const result = await withCancellableProgress("Scanning references", async (progress) => {
			progress.report(1, 10);
			return 42;
		});
		await settle();

		assert.strictEqual(result, 42);
		assert.deepStrictEqual(
			[opened.title, opened.cancellable, opened.closed, opened.messages],
			["Scanning references", true, true, ["1 / 10 files"]],
		);
	});

	it("rejects with the host's error when it fails before the notification starts", async () => {
		const failure = new Error("no notification");
		let ran = false;
		handOver({
			ProgressLocation: { Notification: 15 },
			window: {
				withProgress: async () => {
					await settle();
					throw failure;
				},
			},
		});

		await assert.rejects(
			withCancellableProgress("Scanning references", async () => {
				ran = true;
			}),
			(error: unknown) => error === failure,
		);
		assert.strictEqual(ran, false);
	});

	it("rejects when the host resolves without starting the notification", async () => {
		let ran = false;
		handOver({
			ProgressLocation: { Notification: 15 },
			window: { withProgress: async () => undefined },
		});

		await assert.rejects(
			withCancellableProgress("Scanning references", async () => {
				ran = true;
			}),
			/did not start the progress notification/,
		);
		assert.strictEqual(ran, false);
	});
});
