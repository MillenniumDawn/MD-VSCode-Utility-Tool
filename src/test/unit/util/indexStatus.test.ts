import * as assert from "assert";
import { Commands } from "../../../constants";
import { IndexProgress, registerIndexStatusCommand, withIndexProgress } from "../../../util/indexBuild";
import { IndexTimer } from "../../../util/indexCache";
import { deferred, settle } from "../async";
import { handOver } from "../host";

describe("util/indexBuild status command", () => {
	let ask: () => string;

	beforeEach(() => {
		let run: () => void = () => undefined;
		const shown: string[] = [];
		handOver({
			ProgressLocation: { Notification: 15 } as any,
			commands: {
				registerCommand: ((id: string, handler: () => void) => {
					assert.strictEqual(id, Commands.ShowIndexStatus);
					run = handler;
					return { dispose: () => undefined };
				}) as any,
			},
			window: {
				createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) as any,
				showInformationMessage: (async (message: string) => void shown.push(message)) as any,
				withProgress: (async (_options: unknown, task: (report: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: false })) as any,
			},
		});
		registerIndexStatusCommand();
		ask = () => {
			run();
			return shown.pop()!;
		};
	});

	it("counts the files of every running build and names no part of the code", async () => {
		const end = deferred<void>();
		const progress: Record<string, IndexProgress> = {};
		const timer = new IndexTimer("gfxIndex");
		const builds = ["Building GFX index...", "Building localisation index..."].map((label) =>
			withIndexProgress(label, async (report) => {
				progress[label] = report;
				timer.begin("parse");
				await end.promise;
			}),
		);
		await settle();
		assert.strictEqual(ask(), "Index builds running: Building GFX index...; Building localisation index...");

		progress["Building GFX index..."]!.report(86, 114);
		assert.strictEqual(ask(), "Index builds running: Building GFX index... — 86 / 114 files; Building localisation index...");

		end.resolve();
		await Promise.all(builds);
		timer.dispose();
		assert.strictEqual(ask(), "No index build is running.");
	});
});
