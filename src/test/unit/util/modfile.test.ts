import * as assert from "assert";
import * as path from "path";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { registerModFile, workspaceModFilesCache } from "../../../util/modfile";
import { resetParentModsForTest } from "../../../util/parentmods";
import { fresh, handOver } from "../host";

function uri(fsPath: string): vscode.Uri {
	return { scheme: "file", path: fsPath, fsPath, toString: () => `file://${fsPath}` } as vscode.Uri;
}

class Disposable {
	static from(...items: { dispose(): unknown }[]): Disposable {
		return new Disposable(() => items.forEach((item) => item.dispose()));
	}
	constructor(readonly dispose: () => void) {}
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => (resolve = done));
	return { promise, resolve };
}

// Every fake answers on a microtask, so one turn of the event loop finishes any check not held back.
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("util/modfile status bar with the workspace's mod file", () => {
	const picked = "/ws/Millennium_Dawn.mod";
	const elsewhere = "/mods/other.mod";
	const descriptor = Buffer.from('focus_icon_gfx = { "interface/extra.gfx" }');

	let modFile: string;
	let listing: () => Promise<[string, number][]>;
	let stat: (file: vscode.Uri) => Promise<{ type: number }>;
	let readDescriptor: () => Promise<Uint8Array>;
	let popups: string[];
	let item: { text: string; tooltip: string };
	let changeSettings: () => void;
	let registration: vscode.Disposable | undefined;

	const found = async () => ({ type: 1 });
	const gone = async (): Promise<never> => Promise.reject(new Error("ENOENT"));

	beforeEach(() => {
		modFile = "";
		listing = async () => [["descriptor.txt", 1], ["Millennium_Dawn.mod", 1]];
		stat = found;
		readDescriptor = async () => descriptor;
		popups = [];
		item = { text: "", tooltip: "" };
		workspaceModFilesCache.clear();
		resetParentModsForTest();
		handOver({
			Disposable: Disposable as any,
			StatusBarAlignment: { Left: 1 },
			FileType: { File: 1 },
			Uri: {
				file: uri,
				parse: (value: string) => uri(value.replace(/^file:\/\//, "")),
				joinPath: (base: vscode.Uri, ...parts: string[]) => uri(path.posix.join(base.path, ...parts)),
			},
			commands: { registerCommand: () => new Disposable(() => undefined) },
			window: {
				createStatusBarItem: () =>
					Object.assign(item, { show: () => undefined, dispose: () => undefined }) as any,
				createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) as any,
				showErrorMessage: (async (message: string) => void popups.push(message)) as any,
			},
			workspace: {
				workspaceFolders: [{ uri: uri("/ws") }] as any,
				getConfiguration: () => ({ modFile, parentModPaths: [] }) as any,
				onDidChangeConfiguration: ((listener: (e: vscode.ConfigurationChangeEvent) => void) => {
					changeSettings = () =>
						listener({ affectsConfiguration: (section) => section === "mdHoi4Utilities.modFile" });
					return new Disposable(() => undefined);
				}) as any,
				fs: {
					readFile: () => readDescriptor(),
					readDirectory: (() => listing()) as any,
					stat: ((file: vscode.Uri) => stat(file)) as any,
				},
			},
		});
	});

	afterEach(() => {
		registration?.dispose();
		registration = undefined;
		workspaceModFilesCache.clear();
	});

	function register(): void {
		registration = registerModFile();
	}

	function changeModFile(value: string): void {
		modFile = value;
		changeSettings();
	}

	function assertShows(file: string): void {
		assert.ok(item.text.endsWith(" " + path.posix.basename(file, ".mod")), item.text);
		assert.strictEqual(item.tooltip, file);
	}

	it("names the workspace mod file at startup when the setting is empty", async () => {
		register();
		await settle();

		assertShows(picked);
		assert.deepStrictEqual(popups, []);
	});

	it("says there is no mod descriptor when the workspace has no .mod file", async () => {
		listing = async () => [["descriptor.txt", 1]];

		register();
		await settle();

		assert.ok(item.text.endsWith("(No mod descriptor)"), item.text);
		assert.deepStrictEqual(popups, []);
	});

	it("goes back to the workspace mod file when the setting is cleared", async () => {
		modFile = elsewhere;
		register();
		await settle();
		assertShows(elsewhere);

		changeModFile("");
		await settle();

		assertShows(picked);
	});

	it("reports a mod file the user set that does not exist", async () => {
		modFile = elsewhere;
		stat = gone;

		register();
		await settle();

		assert.ok(item.text.startsWith("$(error) other"), item.text);
		assert.strictEqual(popups.length, 1);
		assert.ok(popups[0]!.startsWith("Mod file not exist: "), popups[0]);
	});

	it("marks a picked mod file that cannot be found without a popup", async () => {
		stat = gone;

		register();
		await settle();

		assert.ok(item.text.startsWith("$(error) Millennium_Dawn"), item.text);
		assert.deepStrictEqual(popups, []);
	});

	it("still shows the item when a workspace folder cannot be read", async () => {
		const failure = new Error("EACCES");
		listing = () => Promise.reject(failure);
		const logged: unknown[] = [];
		const originalConsoleError = console.error;
		console.error = (...args: unknown[]) => void logged.push(...args);

		try {
			register();
			await settle();
		} finally {
			console.error = originalConsoleError;
		}

		assert.ok(item.text.endsWith("(No mod descriptor)"), item.text);
		assert.deepStrictEqual(logged, [failure]);
		assert.deepStrictEqual(popups, []);
	});

	it("keeps a newly set mod file when the startup search finishes late", async () => {
		const held = deferred<[string, number][]>();
		listing = () => held.promise;
		register();

		changeModFile(elsewhere);
		await settle();
		assertShows(elsewhere);

		held.resolve([["Millennium_Dawn.mod", 1]]);
		await settle();

		assertShows(elsewhere);
	});

	it("drops a late answer about a mod file the setting no longer names", async () => {
		const held = deferred<void>();
		stat = async (file) => {
			if (file.fsPath !== elsewhere) {
				return found();
			}
			await held.promise;
			return gone();
		};
		modFile = elsewhere;
		register();

		changeModFile("");
		await settle();
		assertShows(picked);

		held.resolve();
		await settle();

		assertShows(picked);
		assert.deepStrictEqual(popups, []);
	});

	describe("when a preview reads the descriptor", () => {
		let getDescriptorFocusIconGfx: typeof import("../../../util/fileloader").getDescriptorFocusIconGfx;

		beforeEach(() => {
			({ getDescriptorFocusIconGfx } = fresh<typeof import("../../../util/fileloader")>("../../util/fileloader"));
		});

		function holdNextStat(after = found) {
			const held = deferred<{ type: number }>();
			stat = () => {
				stat = after;
				return held.promise;
			};
			return held;
		}

		async function previewUnreadableDescriptor(): Promise<void> {
			const readError = new Error("EACCES");
			readDescriptor = async () => { throw readError; };
			const logError = mock.method(console, "error", () => undefined);
			try {
				assert.deepStrictEqual(await getDescriptorFocusIconGfx(), []);
				assert.strictEqual(logError.mock.calls[0]?.arguments[0], readError);
			} finally {
				logError.mock.restore();
			}
		}

		it("keeps a descriptor read error when the startup stat finishes late", async () => {
			const held = holdNextStat();
			register();
			await settle();

			await previewUnreadableDescriptor();
			assert.match(item.text, /Millennium_Dawn \(cannot read\)$/);

			held.resolve({ type: 1 });
			await settle();

			assert.match(item.text, /Millennium_Dawn \(cannot read\)$/);
		});

		it("keeps the new mod file when a preview finishes reading the old descriptor", async () => {
			const held = deferred<Uint8Array>();
			readDescriptor = () => held.promise;
			register();
			await settle();

			const reading = getDescriptorFocusIconGfx();
			await settle();
			changeModFile(elsewhere);
			await settle();
			assertShows(elsewhere);

			held.resolve(descriptor);
			assert.deepStrictEqual(await reading, ["interface/extra.gfx"]);
			assertShows(elsewhere);
		});

		it("ignores an older descriptor check that fails after a newer read succeeds", async () => {
			register();
			await settle();

			const held = holdNextStat();
			const reading = getDescriptorFocusIconGfx();
			await settle();
			assert.deepStrictEqual(await getDescriptorFocusIconGfx(), ["interface/extra.gfx"]);

			held.resolve({ type: 0 });
			assert.deepStrictEqual(await reading, []);
			assertShows(picked);
		});

		it("reports a missing setting even when a preview check answers first", async () => {
			modFile = elsewhere;
			const held = holdNextStat(gone);
			register();

			assert.deepStrictEqual(await getDescriptorFocusIconGfx(), []);
			held.resolve({ type: 0 });
			await settle();

			assert.match(item.text, /other \(cannot read\)$/);
			assert.strictEqual(popups.length, 1);
			assert.match(popups[0]!, /^Mod file not exist: /);
		});

		it("drops a missing setting warning when a newer preview read succeeded", async () => {
			modFile = elsewhere;
			const held = holdNextStat();
			register();

			assert.deepStrictEqual(await getDescriptorFocusIconGfx(), ["interface/extra.gfx"]);
			held.resolve({ type: 0 });
			await settle();

			assertShows(elsewhere);
			assert.deepStrictEqual(popups, []);
		});

		it("drops a missing setting warning when a newer preview found an unreadable descriptor", async () => {
			modFile = elsewhere;
			const held = holdNextStat();
			register();

			await previewUnreadableDescriptor();
			held.resolve({ type: 0 });
			await settle();

			assert.match(item.text, /other \(cannot read\)$/);
			assert.deepStrictEqual(popups, []);
		});
	});
});

describe("util/modfile picking a mod file in Restricted Mode", () => {
	const manageTrust = "Manage Workspace Trust";
	let pick: () => Promise<void>;
	let said: { message: string; buttons: string[] }[];
	let ran: string[];
	let answer: string | undefined;
	let registration: vscode.Disposable | undefined;

	beforeEach(() => {
		said = [];
		ran = [];
		answer = undefined;
		workspaceModFilesCache.clear();
		resetParentModsForTest();
		// No showQuickPick and no settings to write: reaching for either one fails the test.
		handOver({
			Disposable: Disposable as any,
			StatusBarAlignment: { Left: 1 },
			commands: {
				registerCommand: ((_: string, handler: () => Promise<void>) => {
					pick = handler;
					return new Disposable(() => undefined);
				}) as any,
				executeCommand: (async (command: string) => void ran.push(command)) as any,
			},
			window: {
				createStatusBarItem: () => ({ show: () => undefined, dispose: () => undefined }) as any,
				createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) as any,
				showInformationMessage: (async (message: string, ...buttons: string[]) => {
					said.push({ message, buttons });
					return answer;
				}) as any,
			},
			workspace: {
				isTrusted: false,
				workspaceFolders: undefined,
				getConfiguration: () => ({ modFile: "", parentModPaths: [] }) as any,
				onDidChangeConfiguration: () => new Disposable(() => undefined),
			},
		});
		registration = registerModFile();
	});

	afterEach(() => {
		registration?.dispose();
		registration = undefined;
		workspaceModFilesCache.clear();
	});

	it("says why instead of saving a choice that would be ignored", async () => {
		await pick();

		assert.strictEqual(said.length, 1);
		assert.match(said[0]!.message, /Restricted Mode/);
		assert.deepStrictEqual(said[0]!.buttons, [manageTrust]);
		assert.deepStrictEqual(ran, []);
	});

	it("opens the trust page from the message", async () => {
		answer = manageTrust;

		await pick();

		assert.deepStrictEqual(ran, ["workbench.trust.manage"]);
	});
});
