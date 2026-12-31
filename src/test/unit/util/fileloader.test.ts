import * as assert from "assert";
import * as fs from "fs/promises";
import { mock } from "node:test";
import * as os from "os";
import * as path from "path";
import type * as vscode from "vscode";
import { fresh, handOver } from "../host";
import * as hoiparser from "../../../hoiformat/hoiparser";
import * as sharedFileloader from "../../../util/fileloader";
import { clearDlcZipCache } from "../../../util/fileloader";
import { refreshFeatureFlags } from "../../../util/featureflags";
import { __resetGfxIndexForTests, getGfxContainerFile, getIndexedGfxNames } from "../../../util/gfxindex";
import { Logger } from "../../../util/logger";
import { listIndexFiles } from "../../../util/indexListing";
import { clearInstallPathCache } from "../../../util/installpath";
import { openZipIndex } from "../../../util/nativezip";
import { clearParentModCache, resetParentModsForTest, setResolvedDependencies } from "../../../util/parentmods";
import { cacheNamespaceFor } from "../../../util/indexCache";

// A copy of fileloader per test: openedDocumentUriFor keeps its map of open documents in module
// state and rebuilds it at most every 500 ms, so one test's documents would otherwise go on
// answering for the next one's.
function freshFileloader(): typeof import("../../../util/fileloader") {
	return fresh<typeof import("../../../util/fileloader")>(
		"../../util/fileloader",
	);
}

function uri(fsPath: string, fragment = ""): vscode.Uri {
	return {
		scheme: "file",
		path: fsPath,
		fsPath,
		fragment,
		with: (change: { path?: string; fragment?: string }): vscode.Uri =>
			uri(change.path ?? fsPath, change.fragment ?? fragment),
		toString: () =>
			`file://${fsPath}${fragment === "" ? "" : "#" + fragment}`,
	} as vscode.Uri;
}

describe("workspace index precedence", () => {
	it("indexes the first workspace copy, including after the roots are reversed", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "index-roots-"));
		const roots = [path.join(root, "first"), path.join(root, "second")];
		const sameTime = new Date("2024-01-02T03:04:05Z");
		try {
			for (const [i, folder] of roots.entries()) {
				await fs.mkdir(path.join(folder, "interface", "nested"), { recursive: true });
				for (const name of ["shared.gfx", "nested/shared.gfx"]) {
					const file = path.join(folder, "interface", name);
					await fs.writeFile(file, `sprite_${i}`);
					await fs.utimes(file, sameTime, sameTime);
				}
				await fs.writeFile(path.join(folder, "interface", `only${i}.gfx`), "unique");
			}
			for (const order of [roots, [...roots].reverse()]) {
				handOver({
					Uri: { file: (p: string) => uri(p), parse: (p: string) => uri(p.replace(/^file:\/\//, "")), joinPath: (base: vscode.Uri, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)) },
					FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
					workspace: {
						workspaceFolders: order.map((p) => ({ uri: uri(p) })),
						textDocuments: [],
						getConfiguration: () => ({ modFile: "", parentModPaths: [] }),
						fs: { readDirectory: async (target: vscode.Uri) => (await fs.readdir(target.fsPath, { withFileTypes: true })).map(d => [d.name, d.isDirectory() ? 2 : 1]), stat: async (target: vscode.Uri) => {
							const stat = await fs.stat(target.fsPath);
							return { type: stat.isDirectory() ? 2 : 1, mtime: stat.mtimeMs, ctime: stat.ctimeMs, size: stat.size };
						} },
					},
				});
				const fileloader = freshFileloader();
				fileloader.invalidateFileDiscoveryCache();
				const options = { mod: true, hoi4: false, parent: false, recursively: true };
				const listing = await listIndexFiles({ roots: ["interface"], options });
				assert.deepStrictEqual([...listing.filePaths].sort(), ["interface/nested/shared.gfx", "interface/only0.gfx", "interface/only1.gfx", "interface/shared.gfx"]);
				for (const relative of ["interface/shared.gfx", "interface/nested/shared.gfx"]) {
					const found = listing.uris.get(relative)!;
					const ordinary = await fileloader.getFilePathFromModOrHOI4(relative, options);
					assert.strictEqual(found.fsPath, path.join(order[0]!, relative));
					assert.strictEqual(ordinary?.fsPath, found.fsPath);
					const stamp = listing.stamps.get(relative);
					assert.strictEqual(stamp?.mtime, sameTime.getTime());
					assert.strictEqual(stamp?.size, Buffer.byteLength(`sprite_${order[0] === roots[0] ? 0 : 1}`));
					assert.strictEqual(await fs.readFile(found.fsPath, "utf8"), order[0] === roots[0] ? "sprite_0" : "sprite_1");
				}
			}
			assert.notStrictEqual(cacheNamespaceFor(undefined, roots), cacheNamespaceFor(undefined, [...roots].reverse()));
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});

describe("util/fileloader large listings", () => {
	it("keeps 150,000 workspace paths ordered in both public listing APIs", async () => {
		const names = Array.from(
			{ length: 150_000 },
			(_, index) => `file-${index}.txt`,
		);
		handOver({
			Uri: {
				file: (fsPath: string) => uri(fsPath),
				parse: (value: string) => uri(value),
				joinPath: (base: vscode.Uri, ...parts: string[]) =>
					uri(path.join(base.fsPath, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			workspace: {
				workspaceFolders: [{ uri: uri("/workspace") }],
				getConfiguration: () => ({ modFile: "" }),
				fs: {
					stat: async () => ({ type: 2, mtime: 0, ctime: 0, size: 0 }),
					readDirectory: async () => names.map((name) => [name, 1]),
				},
			},
		});
		const fileloader = freshFileloader();
		fileloader.invalidateFileDiscoveryCache();
		const options = { hoi4: false, parent: false };

		const fileNames = await fileloader.listFilesFromModOrHOI4("interface", options);
		assert.deepStrictEqual(fileNames, names);

		const entries = await fileloader.listFileEntriesFromModOrHOI4("interface", options);
		assert.deepStrictEqual(
			entries.map((entry) => entry.relativePath),
			names,
		);
	});

	it("reports a genuine directory read failure once", async () => {
		let readAttempts = 0;
		const diagnostics: unknown[][] = [];
		const originalConsoleError = console.error;
		console.error = (...args: unknown[]) => diagnostics.push(args);
		handOver({
			Uri: {
				file: (fsPath: string) => uri(fsPath),
				parse: (value: string) => uri(value),
				joinPath: (base: vscode.Uri, ...parts: string[]) =>
					uri(path.join(base.fsPath, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) },
			workspace: {
				workspaceFolders: [{ uri: uri("/workspace") }],
				getConfiguration: () => ({ modFile: "" }),
				fs: {
					stat: async () => ({ type: 2, mtime: 0, ctime: 0, size: 0 }),
					readDirectory: async () => {
						readAttempts++;
						throw new Error("read failed");
					},
				},
			},
		});
		try {
			const fileloader = freshFileloader();
			fileloader.invalidateFileDiscoveryCache();
			assert.deepStrictEqual(
				await fileloader.listFilesFromModOrHOI4("interface", {
					hoi4: false,
					parent: false,
				}),
				[],
			);
			assert.strictEqual(readAttempts, 1);
			assert.strictEqual(diagnostics.length, 1);
			assert.match(String(diagnostics[0]?.[0]), /read failed/);
		} finally {
			console.error = originalConsoleError;
		}
	});

	it("honors cancellation before listing entries", async () => {
		const fileloader = freshFileloader();
		await assert.rejects(
			fileloader.listFileEntriesFromModOrHOI4("interface", {
				token: { isCancellationRequested: true } as vscode.CancellationToken,
			}),
			/cancel/i,
		);
	});
});

// The editor says `interface` is a folder, and then the walk on the real disk cannot list it.
describe("util/fileloader a listing root the native walk cannot read", () => {
	const nodeFs = require("node:fs/promises") as typeof import("node:fs/promises");
	let root: string;
	let errors: string[];

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "unreadable-root-"));
		errors = [];
		mock.method(console, "error", () => undefined);
		mock.method(Logger, "error", (message: string) => errors.push(message));
		handOver({
			Uri: {
				file: (fsPath: string) => uri(fsPath),
				parse: (value: string) => uri(value),
				joinPath: (base: vscode.Uri, ...parts: string[]) =>
					uri(path.join(base.fsPath, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			workspace: {
				workspaceFolders: [{ uri: uri(root) }],
				getConfiguration: () => ({ modFile: "" }),
				fs: {
					stat: async () => ({ type: 2, mtime: 0, ctime: 0, size: 0 }),
					readDirectory: async () => [["a.gfx", 1]],
				},
			},
		});
	});

	afterEach(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	async function list() {
		const fileloader = freshFileloader();
		fileloader.invalidateFileDiscoveryCache();
		const entries = await fileloader.listFileEntriesFromModOrHOI4("interface", {
			hoi4: false,
			parent: false,
		});
		return entries.map(({ relativePath, stamp }) => ({ relativePath, stamp }));
	}

	it("reports a folder it may not read instead of listing it as empty", async () => {
		await fs.mkdir(path.join(root, "interface"));
		mock.method(nodeFs, "readdir", async () => {
			throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
		});

		assert.deepStrictEqual(await list(), []);
		assert.strictEqual(errors.length, 1);
		assert.match(errors[0]!, /EACCES: permission denied/);
	});

	it("asks workspace.fs when the path on disk is not a folder", async () => {
		await fs.writeFile(path.join(root, "interface"), "x");

		assert.deepStrictEqual(await list(), [{ relativePath: "a.gfx", stamp: undefined }]);
		assert.deepStrictEqual(errors, []);
	});
});

// The editor holds each path as an open document reading "OPENED"; every disk read of anything
// else lands in diskReads and answers "DISK".
function handOverFiles(openPaths: string[], diskReads: string[]): void {
	handOver({
		workspace: {
			textDocuments: openPaths.map((openPath) => ({
				uri: uri(openPath),
				getText: () => "OPENED",
			})),
			fs: {
				readFile: (target: vscode.Uri) => {
					diskReads.push(target.fsPath);
					return Promise.resolve(Buffer.from("DISK"));
				},
			},
		},
	});
}

describe("util/fileloader resolved read open-buffer substitution", () => {
	const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
	afterEach(() => Object.defineProperty(process, "platform", platform));

	it("reads the open buffer for the exact file the editor holds", async () => {
		const diskReads: string[] = [];
		handOverFiles(["/mods/events/x.txt"], diskReads);

		const [buffer, resolved] = await freshFileloader()
			.readFileFromModOrHOI4(
				"events/x.txt",
				undefined,
				uri("/mods/events/x.txt"),
			);

		assert.strictEqual(buffer.toString(), "OPENED");
		assert.strictEqual(resolved.fragment, ":opened");
		assert.deepStrictEqual(diskReads, []);
	});

	it("reads the disk file when only a case-distinct file is open on Linux", () => {
		Object.defineProperty(process, "platform", { ...platform, value: "linux" });
		const diskReads: string[] = [];
		handOverFiles(["/mods/events/x.txt"], diskReads);

		return freshFileloader()
			.readFileFromModOrHOI4("Events/X.txt", undefined, uri("/mods/Events/X.txt"))
			.then(([buffer, resolved]) => {
				assert.strictEqual(buffer.toString(), "DISK");
				assert.strictEqual(resolved.fragment, "");
				assert.deepStrictEqual(diskReads, ["/mods/Events/X.txt"]);
			});
	});

	it("reads the open buffer for a case-distinct spelling of the same file on Windows", () => {
		Object.defineProperty(process, "platform", { ...platform, value: "win32" });
		const diskReads: string[] = [];
		handOverFiles(["/mods/Events/X.txt"], diskReads);

		return freshFileloader()
			.readFileFromModOrHOI4("events/x.txt", undefined, uri("/mods/events/x.txt"))
			.then(([buffer, resolved]) => {
				assert.strictEqual(buffer.toString(), "OPENED");
				assert.strictEqual(resolved.fragment, ":opened");
				assert.deepStrictEqual(diskReads, []);
			});
	});

	it("reads the disk file when a Linux file name holds a backslash", function () {
		// A Windows path.resolve turns the backslash into a separator before the key is built.
		if (path.sep === "\\") {
			this.skip();
		}
		Object.defineProperty(process, "platform", { ...platform, value: "linux" });
		const diskReads: string[] = [];
		handOverFiles(["/mods/a\\b.txt"], diskReads);

		return freshFileloader()
			.readFileFromModOrHOI4("a/b.txt", undefined, uri("/mods/a/b.txt"))
			.then(([buffer, resolved]) => {
				assert.strictEqual(buffer.toString(), "DISK");
				assert.strictEqual(resolved.fragment, "");
				assert.deepStrictEqual(diskReads, ["/mods/a/b.txt"]);
			});
	});
});

// The trait and modifier loads read dozens of files and keep their result, so they parse without the
// shared parse cache, which holds sixty-four trees. These run the real fileloader over real files,
// because a mock of one of its exports would not reach the calls it makes to itself.
describe("util/fileloader trait and modifier loads", () => {
	type TraitsModule = typeof import("../../../util/characterTraits");
	type ModifiersModule = typeof import("../../../util/modifiers");

	// More than the parse cache holds, so a load that went through it would push out what else it held.
	const manyTraitFiles = 70;
	const focusFile = "common/national_focus/focus.txt";
	const leaders = "common/country_leader/leaders.txt";
	const constants = "common/country_leader/constants.txt";
	let root: string;
	let documents: { uri: vscode.Uri; getText: () => string }[];
	let diskReads: string[];
	let parsed: string[];
	let loadCharacterTraits: TraitsModule["loadCharacterTraits"];
	let loadModifierDefinitions: ModifiersModule["loadModifierDefinitions"];

	async function write(relativePath: string, text: string): Promise<void> {
		const file = path.join(root, relativePath);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, text);
	}

	function loadBoth() {
		return Promise.all([loadModifierDefinitions(), loadCharacterTraits()]);
	}

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "trait-loads-"));
		documents = [];
		diskReads = [];
		parsed = [];

		await write(focusFile, "focus_tree = { id = test_tree }");
		await write(leaders, "leader_traits = { disk_trait = { army_attack_factor = 0.05 } }");
		await write(constants, "@tier1 = 5\nleader_traits = { tier_trait = { command_cap_increase = @tier1 } }");
		for (let index = 0; index < manyTraitFiles; index++) {
			await write(
				`common/country_leader/many_${index}.txt`,
				`leader_traits = { many_${index} = { army_defence_factor = 0.1 } }`,
			);
		}
		await write("common/unit_leader/commanders.txt", "leader_traits = { my_commander = { attack_skill = 1 } }");
		await write("common/scientist_traits/scientists.txt", "my_scientist = { type = land }");
		await write("common/modifier_definitions/base.txt", "growth = { precision = 1 }");

		handOver({
			Uri: {
				file: (fsPath: string) => uri(fsPath),
				parse: (value: string) => uri(value.replace(/^file:\/\//, "")),
				joinPath: (base: vscode.Uri, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			workspace: {
				workspaceFolders: [{ uri: uri(root) }],
				textDocuments: documents,
				getConfiguration: () => ({ modFile: "", characterTraitStructuralKeys: [], modifierFormatFiles: [] }),
				fs: {
					stat: async (target: vscode.Uri) => {
						const stat = await fs.stat(target.fsPath);
						return { type: stat.isDirectory() ? 2 : 1, mtime: stat.mtimeMs, ctime: stat.ctimeMs, size: stat.size };
					},
					readDirectory: async (target: vscode.Uri) =>
						(await fs.readdir(target.fsPath, { withFileTypes: true })).map((entry) => [entry.name, entry.isDirectory() ? 2 : 1]),
					readFile: (target: vscode.Uri) => {
						diskReads.push(target.fsPath);
						return fs.readFile(target.fsPath);
					},
				},
			},
		});
		mock.method(sharedFileloader, "getDescriptorCharacterTraitStructuralKeys", async () => []);
		mock.method(sharedFileloader, "getDescriptorModifierFormatFiles", async () => []);
		const parseFile = hoiparser.parseHoi4File;
		mock.method(hoiparser, "parseHoi4File", (...args: Parameters<typeof parseFile>) => {
			parsed.push(String(args[1]));
			return parseFile(...args);
		});
		await sharedFileloader.clearDlcZipCache();
		// The loaders' own memos start empty, and they share the one fileloader the test is looking at.
		({ loadCharacterTraits } = fresh<TraitsModule>("../../util/characterTraits"));
		({ loadModifierDefinitions } = fresh<ModifiersModule>("../../util/modifiers"));
	});

	afterEach(async () => {
		mock.restoreAll();
		mock.timers.reset();
		await sharedFileloader.clearDlcZipCache();
		await fs.rm(root, { recursive: true, force: true });
	});

	it("leaves a tree another preview cached in the parse cache", async () => {
		const cached = await sharedFileloader.parseHoi4FileCached(focusFile);

		const [modifiers, traits] = await loadBoth();
		assert.ok(traits.files.length > 64, "the load must read more files than the parse cache holds");
		// Every file was read once, so the cold load did the parsing it is supposed to.
		assert.strictEqual(parsed.length, 1 + traits.files.length + modifiers.files.length);

		parsed.length = 0;
		assert.strictEqual(await sharedFileloader.parseHoi4FileCached(focusFile), cached);
		assert.deepStrictEqual(parsed, []);
	});

	it("parses nothing on a second load and hands back the same results", async () => {
		const first = await loadBoth();
		assert.ok(parsed.length > 0);

		parsed.length = 0;
		const second = await loadBoth();
		assert.deepStrictEqual(parsed, []);
		assert.strictEqual(second[0], first[0]);
		assert.strictEqual(second[1], first[1]);
	});

	it("still resolves a constant a trait file defines for itself", async () => {
		const { traits } = await loadCharacterTraits();
		assert.deepStrictEqual(traits["tier_trait"]?.modifiers, [{ key: "command_cap_increase", value: 5 }]);
		assert.strictEqual((await loadModifierDefinitions()).definitions["growth"]?.precision, 1);
	});

	it("reads a trait file open in the editor from the live document", async () => {
		mock.timers.enable({ apis: ["Date"], now: Date.now() });
		let live = "leader_traits = { live_trait = { army_attack_factor = 0.05 } }";
		documents.push({ uri: uri(path.join(root, leaders)), getText: () => live });

		const first = await loadCharacterTraits();
		assert.ok(first.traits["live_trait"]);
		assert.strictEqual(first.traits["disk_trait"], undefined);
		assert.ok(first.traits["many_0"], "files nobody has open are still read from disk");
		assert.ok(!diskReads.includes(path.join(root, leaders)));

		// An open file never looks unchanged, so the next load reads what the editor holds now.
		live = "leader_traits = { edited_trait = { army_attack_factor = 0.05 } }";
		mock.timers.tick(1);
		const second = await loadCharacterTraits();
		assert.ok(second.traits["edited_trait"]);
		assert.strictEqual(second.traits["live_trait"], undefined);
	});

	it("hands each caller a tree of its own and resolves constants only on request", async () => {
		const file = "common/constants_only.txt";
		await write(file, "@A = 5\nx = @A");
		const valueOfX = (node: hoiparser.Node) => (node.value as hoiparser.Node[]).find((child) => child.name === "x")?.value;

		const plain = await sharedFileloader.parseHoi4FileUncached(file);
		const resolved = await sharedFileloader.parseHoi4FileUncached(file, { resolve: true });
		assert.notStrictEqual(await sharedFileloader.parseHoi4FileUncached(file), plain);
		assert.strictEqual(valueOfX(resolved), 5);
		assert.strictEqual((valueOfX(plain) as hoiparser.SymbolNode).name, "@A");

		// Nothing above went into the parse cache, so this one still has to parse the file.
		parsed.length = 0;
		await sharedFileloader.parseHoi4FileCached(file);
		assert.strictEqual(parsed.length, 1);
	});
});

// A real archive on disk, reached through the DLC path the extension itself uses: the install
// setting points at a fixture whose dlc/dlc001/dlc001.zip is written by adm-zip and read back by
// the production zip reader. `interface/` exists only implicitly -- no folder entries at all --
// while `events/` is spelled out as a trailing-slash entry, which is the distinction issue #717
// turns on. `interface_extra/` shares the `interface` prefix and must never list with it.
describe("util/fileloader DLC zip directory listings", function () {
	const zipMtime = 4242;
	let tempRoot = "";
	let zipPath = "";
	let brokenDlc: "corrupt" | "missing" | undefined;
	let fileloader: typeof import("../../../util/fileloader");

	function makeUri(scheme: string, uriPath: string, fragment = ""): vscode.Uri {
		return {
			scheme,
			path: uriPath,
			fsPath: uriPath,
			fragment,
			with: (change: {
				scheme?: string;
				path?: string;
				fragment?: string;
			}): vscode.Uri =>
				makeUri(
					change.scheme ?? scheme,
					change.path ?? uriPath,
					change.fragment ?? fragment,
				),
			toString: () =>
				`${scheme}://${uriPath}${fragment === "" ? "" : "#" + fragment}`,
		} as vscode.Uri;
	}

	function parseUri(value: string): vscode.Uri {
		const hash = value.indexOf("#");
		const fragment = hash >= 0 ? value.slice(hash + 1) : "";
		const bare = hash >= 0 ? value.slice(0, hash) : value;
		const colon = bare.indexOf(":");
		return makeUri(
			bare.slice(0, colon),
			bare.slice(colon + 1).replace(/^\/\//, ""),
			fragment,
		);
	}

	// The install tree only the hoi4installpath: scheme sees: the folder under test, the dlc roots
	// holding the archive, and the install copy of the one file the archive also holds. Anything
	// else -- including files that exist only in the archive -- does not stat.
	function stat(target: vscode.Uri): Promise<vscode.FileStat> {
		const key = target.path;
		if (key === "/interface" || key === "/dlc" || key === "/dlc/dlc001" || key === "/dlc/dlc000") {
			return Promise.resolve({ type: 2, mtime: 1, ctime: 0, size: 0 });
		}
		if (key === "/interface/shared.txt" || key === "/interface/goals.gfx" ||
			(key === "/dlc/dlc000/broken.zip" && brokenDlc === "corrupt")) {
			return Promise.resolve({ type: 1, mtime: 1, ctime: 0, size: 0 });
		}
		if (key === "/dlc/dlc001/dlc001.zip") {
			return Promise.resolve({
				type: 1,
				mtime: zipMtime,
				ctime: 0,
				size: 0,
			});
		}
		return Promise.reject(new Error("ENOENT: " + key));
	}

	function readDirectory(
		target: vscode.Uri,
	): Promise<[string, vscode.FileType][]> {
		switch (target.path) {
			case "/interface":
				return Promise.resolve(brokenDlc ? [["shared.txt", 1], ["goals.gfx", 1]] : [["shared.txt", 1]]);
			case "/dlc":
				return Promise.resolve(brokenDlc ? [["dlc000", 2], ["dlc001", 2]] : [["dlc001", 2]]);
			case "/dlc/dlc000":
				return Promise.resolve([["broken.zip", 1]]);
			case "/dlc/dlc001":
				return Promise.resolve([["dlc001.zip", 1]]);
			default:
				return Promise.reject(new Error("ENOENT: " + target.path));
		}
	}

	beforeEach(async function () {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "md-dlc-zip-"));
		zipPath = path.join(tempRoot, "dlc", "dlc001", "dlc001.zip");
		await fs.mkdir(path.dirname(zipPath), { recursive: true });
		await fs.mkdir(path.join(tempRoot, "interface"), { recursive: true });
		await fs.writeFile(
			path.join(tempRoot, "interface", "shared.txt"),
			"install copy",
		);

		const AdmZip = require("adm-zip");
		const zip = new AdmZip();
		zip.addFile("interface/shared.txt", Buffer.from("zip copy"));
		zip.addFile("interface/zip_only.gfx", Buffer.from("zip only"));
		zip.addFile("interface/nested/deep.gfx", Buffer.from("deep"));
		zip.addFile("interface_extra/leak.gfx", Buffer.from("leak"));
		zip.addFile("events/", Buffer.alloc(0)); // the explicit trailing-slash folder entry
		zip.addFile("events/zip_event.txt", Buffer.from("event"));
		zip.addFile("events/nested/sub.txt", Buffer.from("sub"));
		zip.writeZip(zipPath);

		handOver({
			Uri: {
				file: (fsPath: string) => makeUri("file", fsPath),
				parse: (value: string) => parseUri(value),
				joinPath: (base: vscode.Uri, ...parts: string[]) =>
					makeUri(base.scheme, path.posix.join(base.path, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			ProgressLocation: { Notification: 15 },
			window: {
				createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }),
				withProgress: (_options: unknown, task: (report: unknown, token: unknown) => unknown) =>
					task({ report: () => undefined }, { isCancellationRequested: false }),
			},
			workspace: {
				textDocuments: [],
				getConfiguration: () => ({
					modFile: "",
					installPath: tempRoot,
					loadDlcContents: true,
					gfxIndex: !!brokenDlc,
				}),
				fs: {
					stat, readDirectory,
					readFile: (target: vscode.Uri) => fs.readFile(target.scheme === "file" ? target.fsPath : path.join(tempRoot, target.path)),
				},
			},
		});
		clearInstallPathCache();
		clearParentModCache();
		await clearDlcZipCache(); // the caches above are shared module state; the fixture path changes per test
		fileloader = freshFileloader();
	});

	afterEach(async function () {
		await clearDlcZipCache();
		clearInstallPathCache();
		clearParentModCache();
		await fs.rm(tempRoot, { recursive: true, force: true });
	});

	for (const failure of ["corrupt", "missing"] as const) {
		it(`indexes the resolved vanilla goals file and keeps the next DLC when a ZIP is ${failure}`, async () => {
			const file = "interface/goals.gfx";
			const sprite = "GFX_focus_generic_industrialists";
			await fs.writeFile(path.join(tempRoot, file), `spriteTypes = {
				SpriteType = { name = "${sprite}" texturefile = "gfx/interface/goals/test.dds" }
			}`);
			if (failure === "corrupt") {
				await fs.mkdir(path.join(tempRoot, "dlc", "dlc000"));
				await fs.writeFile(path.join(tempRoot, "dlc", "dlc000", "broken.zip"), "bad zip");
			}
			const warnings: string[] = [];
			const warn = mock.method(Logger, "warn", (message: string) => warnings.push(message));
			brokenDlc = failure;
			refreshFeatureFlags();
			__resetGfxIndexForTests();
			try {
				const resolved = await fileloader.getFilePathFromModOrHOI4(file);
				assert.strictEqual(resolved?.scheme, "hoi4installpath");
				assert.strictEqual(resolved.path, "/interface/goals.gfx");
				assert.ok((await getIndexedGfxNames()).includes(sprite));
				assert.strictEqual(await getGfxContainerFile(sprite), file);
				assert.ok(warnings.some(message => message.includes("broken.zip")));
				assert.deepStrictEqual(await fileloader.listFilesFromModOrHOI4("interface"), ["shared.txt", "goals.gfx", "zip_only.gfx"]);
				const entry = await fileloader.getFilePathFromModOrHOI4("interface/zip_only.gfx");
				assert.strictEqual(entry?.path, "/dlc/dlc001/dlc001.zip");
			} finally {
				warn.mock.restore();
				brokenDlc = undefined;
				refreshFeatureFlags();
				__resetGfxIndexForTests();
			}
		});
	}

	it("reads events/ as an explicit folder entry and interface/ as only implied by its files", async function () {
		const names = (await openZipIndex(zipPath)).entries.map(
			(entry) => entry.name,
		);
		assert.ok(
			names.includes("events/"),
			"the fixture must spell events/ out as an entry",
		);
		assert.ok(
			!names.includes("interface/"),
			"the fixture must leave interface/ implied by its files",
		);
	});

	it("lists 150,000 mocked DLC names and entries in archive order", async function () {
		const names = Array.from(
			{ length: 150_000 },
			(_, index) => `file-${index}.txt`,
		);
		const largeEntries = names.map((relativePath) => ({
			relativePath,
			entryName: `interface/${relativePath}`,
			size: 0,
		}));
		const originalListDir = fileloader.DlcZip.prototype.listDir;
		const originalListEntries = fileloader.DlcZip.prototype.listEntries;
		fileloader.DlcZip.prototype.listDir = () => names;
		fileloader.DlcZip.prototype.listEntries = () => largeEntries;
		try {
			const expected = ["shared.txt", ...names];
			assert.deepStrictEqual(
				await fileloader.listFilesFromModOrHOI4("interface"),
				expected,
			);

			const entries = await fileloader.listFileEntriesFromModOrHOI4("interface");
			assert.deepStrictEqual(
				entries.map((entry) => entry.relativePath),
				expected,
			);
		} finally {
			fileloader.DlcZip.prototype.listDir = originalListDir;
			fileloader.DlcZip.prototype.listEntries = originalListEntries;
		}
	});

	it("lists a folder the archive stores only as a trailing-slash entry", async function () {
		assert.deepStrictEqual(await fileloader.listFilesFromModOrHOI4("events"), [
			"zip_event.txt",
		]);
	});

	it("lists a folder the archive only implies through its files", async function () {
		assert.deepStrictEqual(
			await fileloader.listFilesFromModOrHOI4("interface"),
			["shared.txt", "zip_only.gfx"],
		);
	});

	it("honors recursive listings with nested relative names, without leaking a prefix sibling", async function () {
		// Sorted: the order of files inside an archive is the archive's own, while presence and
		// paths are the contract.
		assert.deepStrictEqual(
			(
				await fileloader.listFilesFromModOrHOI4("interface", {
					recursively: true,
				})
			).sort(),
			["nested/deep.gfx", "shared.txt", "zip_only.gfx"],
		);
		assert.deepStrictEqual(
			(
				await fileloader.listFilesFromModOrHOI4("events", {
					recursively: true,
				})
			).sort(),
			["nested/sub.txt", "zip_event.txt"],
		);
		assert.deepStrictEqual(
			await fileloader.listFilesFromModOrHOI4("interface_extra"),
			["leak.gfx"],
		);
	});

	it("hands the entry listing resolvable zip URIs and the archive's mtime", async function () {
		const entries = await fileloader.listFileEntriesFromModOrHOI4(
			"interface",
			{ recursively: true },
		);

		const deep = entries.find(
			(entry) => entry.relativePath === "nested/deep.gfx",
		);
		assert.ok(deep, "the nested file must be listed");
		assert.strictEqual(deep.uri.scheme, "hoi4installpath");
		assert.strictEqual(deep.uri.fragment, "interface/nested/deep.gfx");
		assert.strictEqual(deep.stamp?.mtime, zipMtime);
		assert.strictEqual(deep.stamp?.size, Buffer.byteLength("deep"));

		const shared = entries.find((entry) => entry.relativePath === "shared.txt");
		// The install folder is visited before the archive, so its copy of the shared file wins.
		assert.strictEqual(shared?.uri.scheme, "file");

		const resolved = await fileloader.getFilePathFromModOrHOI4(
			"interface/nested/deep.gfx",
		);
		assert.ok(resolved);
		assert.strictEqual(resolved.toString(), deep.uri.toString());
	});

	it("reads listed entries using archive casing rather than the requested directory casing", async function () {
		for (const recursively of [false, true]) {
			const entries = await fileloader.listFileEntriesFromModOrHOI4("INTERFACE", { recursively });
			assert.strictEqual(entries.length, recursively ? 3 : 2);
			for (const entry of entries) {
				assert.strictEqual(entry.uri.fragment, `interface/${entry.relativePath}`);
				const [buffer] = await fileloader.readFileFromModOrHOI4(
					`INTERFACE/${entry.relativePath}`, undefined, entry.uri,
				);
				assert.strictEqual(buffer.toString(), {
					"shared.txt": "zip copy", "zip_only.gfx": "zip only", "nested/deep.gfx": "deep",
				}[entry.relativePath]);
			}
		}
	});

	it("dates and resolves every archive file through the index listing path", async function () {
		const listing = await listIndexFiles({
			roots: ["interface", "events"],
			options: { recursively: true },
		});

		assert.deepStrictEqual([...listing.filePaths].sort(), [
			"events/nested/sub.txt",
			"events/zip_event.txt",
			"interface/nested/deep.gfx",
			"interface/shared.txt",
			"interface/zip_only.gfx",
		]);
		// The install folder is still the source of the file both hold.
		assert.strictEqual(listing.uris.get("interface/shared.txt")?.scheme, "file");
		const deep = listing.stamps.get("interface/nested/deep.gfx");
		assert.strictEqual(deep?.mtime, zipMtime);
		assert.strictEqual(deep?.size, Buffer.byteLength("deep"));
		const event = listing.stamps.get("events/zip_event.txt");
		assert.strictEqual(event?.mtime, zipMtime);
		assert.strictEqual(event?.size, Buffer.byteLength("event"));
		assert.strictEqual(
			listing.uris.get("events/nested/sub.txt")?.fragment,
			"events/nested/sub.txt",
		);
		assert.strictEqual(
			listing.filePaths.some((filePath) => filePath.includes("leak")),
			false,
		);
	});
});

describe("util/fileloader canSearchEverySource", () => {
	const folder = "common/national_focus";
	let folders: string[];
	let installPath: string;
	let descriptor: string;

	beforeEach(() => {
		folders = ["/game", "/parent"];
		installPath = "/game";
		descriptor = 'name = "Mod"';
		handOver({
			FileType: { File: 1, Directory: 2 },
			Uri: { file: (p: string) => uri(p), parse: (p: string) => uri(p.replace(/^file:\/\//, "")), joinPath: (base: vscode.Uri, ...parts: string[]) => uri(path.posix.join(base.path, ...parts)) },
			workspace: {
				workspaceFolders: [{ uri: uri("/mod") }],
				getConfiguration: () => ({ installPath, modFile: "/mod/my.mod", parentModPaths: ["/parent"] }),
				fs: {
					stat: async ({ path: p }: vscode.Uri) => {
						if (p !== "/mod/my.mod" && !folders.includes(p)) {
							throw new Error("ENOENT");
						}
						return { type: folders.includes(p) ? 2 : 1, mtime: 1 };
					},
					readFile: async () => Buffer.from(descriptor),
				},
			},
		});
		clearInstallPathCache();
		resetParentModsForTest();
	});

	afterEach(() => {
		clearInstallPathCache();
		resetParentModsForTest();
	});

	const replaced = `replace_path = "${folder}"`;
	for (const [expected, when, arrange] of [
		[true, "the game and the parent mod are there", () => {}],
		[false, "no game folder is set", () => { installPath = ""; }],
		[false, "the game folder does not exist", () => { folders = ["/parent"]; }],
		[false, "the parent mod's folder does not exist", () => { folders = ["/game"]; }],
		[false, "a mod it depends on was not found", () => { setResolvedDependencies([], ["Millennium Dawn"]); }],
		[true, "no game folder is set and the mod replaces the folder", () => { installPath = ""; descriptor = replaced; }],
		[false, "no game folder is set and the mod replaces another folder", () => { installPath = ""; descriptor = 'replace_path = "events"'; }],
		[false, "the mod replaces the folder and its parent mod's does not exist", () => { folders = ["/game"]; descriptor = replaced; }],
	] as const) {
		it(`is ${expected} when ${when}`, async () => {
			arrange();
			assert.strictEqual(await freshFileloader().canSearchEverySource(folder), expected);
		});
	}
});
