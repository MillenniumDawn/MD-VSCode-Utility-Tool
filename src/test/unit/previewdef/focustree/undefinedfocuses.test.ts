import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import * as fileloader from "../../../../util/fileloader";
import * as hoiparser from "../../../../hoiformat/hoiparser";
import * as moddependencies from "../../../../util/moddependencies";
import { findUndefinedFocuses } from "../../../../previewdef/focustree/undefinedfocuses";

describe("previewdef/focustree/undefinedfocuses", () => {
	// The focus files of every source. One without a text cannot be read.
	let files: Record<string, string | undefined>;
	let everySource: boolean;
	let parse: { mock: { callCount(): number } };
	let read: string[];

	beforeEach(() => {
		files = {};
		everySource = true;
		read = [];
		mock.method(fileloader, "canSearchEverySource", async (folder: string) => everySource && folder === "common/national_focus");
		mock.method(fileloader, "listFileEntriesFromModOrHOI4", async (folder: string) => Object.keys(files).map((relativePath) => ({
			relativePath,
			uri: { path: `/found/${folder}/${relativePath}` } as vscode.Uri,
			stamp: undefined,
		})));
		mock.method(fileloader, "readFileFromModOrHOI4", async (file: string, _options: unknown, uri: vscode.Uri) => {
			assert.strictEqual(uri.path, `/found/${file}`);
			const name = file.replace("common/national_focus/", "");
			read.push(name);
			const text = files[name];
			if (text === undefined) {
				throw new Error("no permission");
			}
			return [Buffer.from(text), uri];
		});
		parse = mock.method(hoiparser, "parseHoi4File");
	});

	afterEach(() => mock.restoreAll());

	const find = async (ids: string[], searched: string[] = []) => [...await findUndefinedFocuses(new Set(ids), searched)];

	it("finds a focus wherever a file defines it", async () => {
		files["tree.txt"] = "focus_tree = { id = t focus = { id = in_tree } }";
		files["quoted.txt"] = `focus_tree = { focus = { ID="quoted" } }`;
		files["shared.TXT"] = "shared_focus = { id = group focus = { id = in_group } } shared_focus = { id = shared }";
		files["joint.txt"] = "joint_focus = { id = joint x = 0 y = 0 } }";
		assert.deepStrictEqual(await find(["in_tree", "quoted", "in_group", "shared", "joint", "typo"]), ["typo"]);
	});

	for (const [what, text] of [
		["is only named", "focus_tree = { focus = { id = a prerequisite = { focus = gone } available = { has_completed_focus = gone } } }"],
		["is the start of a longer ID", "focus_tree = { focus = { id = gone_for_good } }"],
		["belongs to something else", "focus_tree = { focus = { id = a completion_reward = { country_event = { id = gone } } } }"],
		["is commented out", "focus_tree = {\n\tfocus = { id = a }\n#\tfocus = { id = gone }\n}"],
		["is commented out before a closing brace too many", "shared_focus = { id = a }\n# id = gone\n}"],
	] as const) {
		it(`does not take an ID that ${what} for a definition`, async () => {
			files["a.txt"] = text;
			assert.deepStrictEqual(await find(["gone"]), ["gone"]);
		});
	}

	it("parses only a file that seems to define the focus", async () => {
		files["a.txt"] = "focus_tree = { focus = { id = a prerequisite = { focus = gone } } }";
		files["b.txt"] = "focus_tree = { focus = { id = gone_for_good } }";
		files["readme.md"] = "id = gone";
		await find(["gone"]);
		assert.deepStrictEqual(read.sort(), ["a.txt", "b.txt"]);
		assert.strictEqual(parse.mock.callCount(), 0);
		files["c.txt"] = "focus_tree = { focus = { id = gone } }";
		assert.deepStrictEqual(await find(["gone"]), []);
		assert.strictEqual(parse.mock.callCount(), 1);
	});

	it("does not read the files that were searched already", async () => {
		files["a.txt"] = "focus_tree = { focus = { id = gone } }";
		files["b.txt"] = "";
		assert.deepStrictEqual(await find(["gone"], ["common/national_focus/a.txt"]), ["gone"]);
		assert.deepStrictEqual(read, ["b.txt"]);
	});

	it("reads nothing when there is nothing to look for", async () => {
		files["a.txt"] = "";
		assert.deepStrictEqual(await find([]), []);
		assert.deepStrictEqual(read, []);
	});

	describe("claims nothing", () => {
		it("while a source is not there to search", async () => {
			everySource = false;
			files["a.txt"] = "";
			assert.deepStrictEqual(await find(["gone"]), []);
			assert.deepStrictEqual(read, []);
		});

		it("before the parent mods are known", async () => {
			mock.method(moddependencies, "whenModDependenciesSettled", async () => {
				await new Promise(setImmediate);
				files["parent.txt"] = "focus_tree = { focus = { id = from_parent } }";
			});
			assert.deepStrictEqual(await find(["from_parent"]), []);
		});

		it("about a focus that a file with a syntax error seems to define", async () => {
			files["broken.txt"] = "focus_tree = { focus = { id = here } focus = { id = other prerequisite = { focus = gone } } } }";
			assert.deepStrictEqual(await find(["here", "gone"]), ["gone"]);
		});

		it("when a file cannot be read", async () => {
			files["locked.txt"] = undefined;
			assert.deepStrictEqual(await find(["gone"]), []);
		});
	});
});
