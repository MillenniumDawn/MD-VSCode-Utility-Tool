import * as assert from "assert";
import { execFile } from "child_process";
import * as path from "path";
import { promisify } from "util";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { getDependenciesFromText, scanReferencesForEvents } from "../../../util/dependency";
import * as fileloader from "../../../util/fileloader";
import { handOver } from "../host";

// Scans `head + fill.repeat(count) + tail` in a child that is killed after 2 s, so a scan that
// goes quadratic fails the test instead of hanging the run. The text is built in the child
// because an argument that long does not fit on a command line.
async function scanInChild(head: string, fill: string, count: number, tail: string): Promise<unknown> {
	// Without the coverage collector: it would slow the child down and is not under test.
	const { NODE_V8_COVERAGE: _coverage, ...env } = process.env;
	const { stdout } = await promisify(execFile)(process.execPath, [
		"--require", path.join(__dirname, "..", "setup.js"),
		"-e", `
			const { getDependenciesFromText } = require(process.argv[1]);
			const { head, fill, count, tail } = JSON.parse(process.argv[2]);
			process.stdout.write(JSON.stringify(getDependenciesFromText(head + fill.repeat(count) + tail)));
		`,
		require.resolve("../../../util/dependency"),
		JSON.stringify({ head, fill, count, tail }),
	], { env, timeout: 2000, killSignal: "SIGKILL" });
	return JSON.parse(stdout);
}

describe("util/dependency reference scan files", () => {
	afterEach(() => mock.restoreAll());

	const source = "add_namespace = main country_event = { id = main.1 title = main.title immediate = { country_event = { id = linked.1 } } }";
	const linked = "add_namespace = linked country_event = { id = linked.1 }";

	// Scans an event file with `source` in a mod of these files.
	async function scan(files: Record<string, string>, settings: Record<string, unknown> = {}) {
		handOver({
			workspace: { getConfiguration: () => settings as never, getWorkspaceFolder: () => undefined },
			Position: class { constructor(public line: number, public character: number) {} },
		});
		const reads: string[] = [];
		const inserted: string[] = [];
		const uri = (file: string): vscode.Uri => ({
			scheme: "file", fsPath: file, path: file,
			toString: () => file, with: () => uri(file),
		}) as unknown as vscode.Uri;
		mock.method(fileloader, "listFilesFromModOrHOI4", async (folder: string, options?: fileloader.ListFilesOptions) =>
			Object.keys(files)
				.filter(file => file.startsWith(folder + "/"))
				.map(file => file.slice(folder.length + 1))
				.filter(file => options?.recursively || !file.includes("/")));
		mock.method(fileloader, "readFileFromModOrHOI4", async (file: string) => {
			reads.push(file);
			return [Buffer.from(files[file]!), uri(file)];
		});
		const editor = {
			document: { uri: uri("events/main.txt"), isClosed: false, getText: () => source },
			edit: async (apply: (edit: vscode.TextEditorEdit) => void) => {
				apply({ insert: (_position: vscode.Position, text: string) => inserted.push(text) } as unknown as vscode.TextEditorEdit);
				return true;
			},
		} as unknown as vscode.TextEditor;

		assert.strictEqual(await scanReferencesForEvents(editor), "done");
		return { reads, inserted };
	}

	it("reads scripts and localisation only, not documentation or backup files with matching content", async () => {
		const text = 'l_english:\n main.title: "Title"\n';
		const { reads, inserted } = await scan({
			"events/linked.txt": linked, "events/README.md": linked, "events/backup.txt.bak": linked,
			"localisation/english.yml": text, "localisation/README.md": text, "localisation/english.yml~": text,
		});

		assert.deepStrictEqual(reads, ["events/linked.txt", "localisation/english.yml"]);
		assert.deepStrictEqual(inserted, ["#!event:events/linked.txt\n#!localisation:localisation/english.yml\n"]);
	});

	describe("in the folders of localisation/", () => {
		// The form the game's own files have: a version number between the key and its text.
		const files = {
			"localisation/english/events/main_l_english.yml": 'l_english:\n main.title:0 "Title"\n',
			"localisation/english/other_l_english.yml": 'l_english:\n main.title.long:0 "Not asked for"\n # main.title:0 "Commented out"\n',
			"localisation/german/main_l_german.yml": 'l_german:\n main.title:0 "Titel"\n',
			"localisation/wrong_l_english.yml": 'l_german:\n main.title:0 "Titel"\n',
		};

		it("adds the file that has the title, without reading files named after another language", async () => {
			const { reads, inserted } = await scan(files);

			assert.deepStrictEqual(inserted, ["#!localisation:localisation/english/events/main_l_english.yml\n"]);
			assert.deepStrictEqual(reads, Object.keys(files).filter(file => !file.includes("_l_german")));
		});

		it("adds the file of the preview language", async () => {
			const { inserted } = await scan(files, { previewLocalisation: "German" });

			assert.deepStrictEqual(inserted, ["#!localisation:localisation/german/main_l_german.yml\n"]);
		});
	});
});

describe("util/dependency marker parsing", () => {
	const cases: [string, string[], { type: string; path: string }[]][] = [
		["nothing from ordinary lines and comments", ["", "name = 1", "# a regular comment"], []],
		["txt and yml files, and a file whose extension is its type", [
			"#!event:events/foo.txt",
			"#!localisation:localisation/replace/english.yml",
			"#!sprite:data/foo.sprite",
			"#!sprite:gfx/sprite.gfx",
			"#!event:events/foo.png",
		], [
			{ type: "event", path: "events/foo.txt" },
			{ type: "localisation", path: "localisation/replace/english.yml" },
			{ type: "sprite", path: "data/foo.sprite" },
		]],
		["markers in declaration order", [
			"#!event:events/a.txt",
			"#!localisation:localisation/a.yml",
			"#!event:events/b.txt",
		], [
			{ type: "event", path: "events/a.txt" },
			{ type: "localisation", path: "localisation/a.yml" },
			{ type: "event", path: "events/b.txt" },
		]],
		["one forward slash for each run of slashes or backslashes", [
			"#!event:events\\\\sub\\\\foo.txt",
			"#!event:events//sub//bar.txt",
		], [
			{ type: "event", path: "events/sub/foo.txt" },
			{ type: "event", path: "events/sub/bar.txt" },
		]],
		["a path with spaces after the colon", ["#!event:  events/foo.txt"], [{ type: "event", path: "events/foo.txt" }]],
	];

	for (const [title, lines, expected] of cases) {
		it(`reads ${title}`, () => {
			assert.deepStrictEqual(getDependenciesFromText(lines.join("\n") + "\n"), expected);
		});
	}

	it("scans a very long malformed marker line in linear time", async function () {
		this.timeout(5000);
		assert.deepStrictEqual(await scanInChild("#!event:", ":", 300000, "\n#!event:events/a.txt"),
			[{ type: "event", path: "events/a.txt" }]);
	});

	it("scans a very long run of blank CRLF lines in linear time", async function () {
		this.timeout(5000);
		assert.deepStrictEqual(await scanInChild("", "\r\n", 200000, "x\n#!event:events/b.txt"),
			[{ type: "event", path: "events/b.txt" }]);
	});

	for (const padding of ["  ", "\t", " \t "]) {
		it(`trims path whitespace before checking extensions: ${JSON.stringify(padding)}`, () => {
			assert.deepStrictEqual(getDependenciesFromText(`#!event:events/foo.txt${padding}\r\n`),
				[{ type: "event", path: "events/foo.txt" }]);
		});
	}

	it("reads CRLF lines, keeping colons in the path and the extension after the last dot", () => {
		assert.deepStrictEqual(getDependenciesFromText([
			"  #!event:events/has:colon.part.txt",
			"#!event:events/two.txt",
		].join("\r\n")), [
			{ type: "event", path: "events/has:colon.part.txt" },
			{ type: "event", path: "events/two.txt" },
		]);
	});

	it("keeps extension and type case sensitivity and rejects incomplete markers", () => {
		assert.deepStrictEqual(getDependenciesFromText([
			"#!event:events/foo.TXT", "#!:foo.txt", "#!event:foo", "#!event:foo.",
			"#!event\n:foo.txt", "name = #!event:events/foo.txt", "#!GFX:interface/foo.gfx",
		].join("\n")), []);
	});

	for (const separator of ["\u2028", "\u2029"]) {
		it(`preserves marker boundaries at ${JSON.stringify(separator)}`, () => {
			assert.deepStrictEqual(getDependenciesFromText(`#!event:events/a.txt${separator}#!event:events/b.txt`), [
				{ type: "event", path: "events/a.txt" },
				{ type: "event", path: "events/b.txt" },
			]);
			assert.deepStrictEqual(getDependenciesFromText(`#!event${separator}:events/a.txt`), []);
		});
	}
});
