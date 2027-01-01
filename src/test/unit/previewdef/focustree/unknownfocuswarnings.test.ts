import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as guiwindowindex from "../../../../util/guiwindowindex";
import * as titlebar from "../../../../previewdef/focustree/titlebar";
import { FocusTreeLoader } from "../../../../previewdef/focustree/loader";
import { auditFocusTrees } from "../../../../previewdef/focustree/warningreport";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import { LoaderSession } from "../../../../util/loader/loader";
import { handOver } from "../../host";

const folder = "common/national_focus";

describe("previewdef/focustree unknown prerequisites", () => {
	// The focus files of the mod, and the ones only the game has.
	let files: Record<string, string>;
	let gameFiles: Record<string, string>;
	let searches: number;
	let reports: string[];

	beforeEach(() => {
		files = {};
		gameFiles = {};
		searches = 0;
		reports = [];
		handOver({
			ProgressLocation: { Notification: 15 },
			workspace: {
				getConfiguration: () => ({ useConditionInFocus: true, sharedFocusIndex: false, get: () => undefined }),
				openTextDocument: async ({ content }: { content: string }) => { reports.push(content); return {} as never; },
			},
			window: {
				withProgress: async (_options: unknown, run: (progress: unknown, token: unknown) => unknown) =>
					run({ report: () => undefined }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) }),
				showTextDocument: async () => ({}) as never,
			},
		});
		refreshFeatureFlags();
		mock.method(gfxindex, "getGfxContainerFiles", async () => []);
		mock.method(guiwindowindex, "listGuiGfxFiles", async () => []);
		mock.method(titlebar, "getFocusOverlayGfxFiles", async () => []);
		mock.method(titlebar, "loadDefaultTitlebarSprite", async () => undefined);
		mock.method(fileloader, "canSearchEverySource", async () => true);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		mock.method(fileloader, "listFilesFromModOrHOI4", async (_folder: string, options?: { hoi4?: boolean }) =>
			Object.keys(options?.hoi4 === false ? files : { ...gameFiles, ...files }));
		mock.method(fileloader, "listFileEntriesFromModOrHOI4", async () => {
			searches++;
			return Object.keys({ ...gameFiles, ...files }).map((relativePath) => ({ relativePath }));
		});
		mock.method(fileloader, "readFileFromModOrHOI4", async (file: string) =>
			[Buffer.from({ ...gameFiles, ...files }[file.replace(`${folder}/`, "")]!)]);
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
	});

	async function preview(name: string) {
		const { result, dependencies } = await new FocusTreeLoader(`${folder}/${name}`, async () => files[name]!).load(new LoaderSession(false));
		return { warnings: result.focusTrees.flatMap((tree) => tree.warnings), followsFolder: dependencies.includes(`${folder}/*`) };
	}

	const treeWith = (keys: string) => `focus_tree = {
	id = t
	focus = { id = t_a x = 1 y = 0 }
	focus = { id = t_b x = 1 y = 1 ${keys} }
}`;

	describe("in the preview", () => {
		it("names each one that no file defines, once per focus", async () => {
			files["a.txt"] = treeWith(`prerequisite = { focus = t_aa focus = t_a } prerequisite = { OR = { t_aa t_or } }
		mutually_exclusive = { focus = t_c focus = t_a_too } mutually_exclusive = { focus = t_c }`);
			gameFiles["game.txt"] = "focus_tree = { focus = { id = t_a_too } }";
			const { warnings, followsFolder } = await preview("a.txt");
			assert.deepStrictEqual(warnings.map(({ source, text }) => [source, text]), [
				["t_b", "Prerequisite t_aa of focus t_b does not exist."],
				["t_b", "Prerequisite t_or of focus t_b does not exist."],
				["t_b", "Mutually exclusive focus t_c of focus t_b does not exist."],
			]);
			assert.strictEqual(followsFolder, true);
		});

		it("names one of a grouped shared focus and of a joint focus", async () => {
			files["a.txt"] = `shared_focus = { id = group focus = { id = grouped x = 0 y = 0 prerequisite = { focus = typo_a } } }
joint_focus = { id = joint x = 3 y = 0 mutually_exclusive = { focus = typo_b } }`;
			assert.deepStrictEqual((await preview("a.txt")).warnings.map(({ text }) => text), [
				"Prerequisite typo_a of focus grouped does not exist.",
				"Mutually exclusive focus typo_b of focus joint does not exist.",
			]);
		});

		it("does not take an empty name for a focus", async () => {
			files["a.txt"] = treeWith('prerequisite = { focus = "" }');
			assert.deepStrictEqual(await preview("a.txt"), { warnings: [], followsFolder: false });
		});

		it("looks no further for the focuses of the file itself and of the files it imports", async () => {
			files["shared.txt"] = "shared_focus = { id = s x = 8 y = 0 } shared_focus = { id = unused x = 20 y = 0 }";
			files["a.txt"] = `#!focus:${folder}/shared.txt
shared_focus = { id = own x = 3 y = 0 mutually_exclusive = { focus = t_a } }
joint_focus = { id = joint x = 5 y = 0 prerequisite = { focus = own } }
${treeWith("prerequisite = { focus = t_a focus = own focus = s focus = unused }")}`;
			assert.deepStrictEqual(await preview("a.txt"), { warnings: [], followsFolder: false });
			assert.strictEqual(searches, 0);
		});

		it("recognises definitions after comments and IDs supplied by a file constant", async () => {
			files["a.txt"] = treeWith("prerequisite = { focus = later } mutually_exclusive = { focus = other }");
			files["b.txt"] = `focus_tree = {
	focus = { id # note
		= # another note
		"later" }
}`;
			files["c.txt"] = "@target = other\nfocus_tree = { focus = { id = @target } }";
			assert.deepStrictEqual(await preview("a.txt"), { warnings: [], followsFolder: true });
		});

		it("follows the focus files, so defining the focus elsewhere clears the warning", async () => {
			files["a.txt"] = treeWith("prerequisite = { focus = later }");
			files["b.txt"] = "focus_tree = { focus = { id = other } }";
			assert.strictEqual((await preview("a.txt")).warnings.length, 1);
			files["b.txt"] = "focus_tree = { focus = { id = later } }";
			assert.deepStrictEqual(await preview("a.txt"), { warnings: [], followsFolder: true });
		});

		it("shows the one of an imported shared focus in the tree that imports it", async () => {
			files["shared.txt"] = "shared_focus = { id = s x = 8 y = 0 prerequisite = { focus = typo } }";
			files["a.txt"] = `#!focus:${folder}/shared.txt\nfocus_tree = { id = t shared_focus = s focus = { id = t_a x = 1 y = 0 } }`;
			const { warnings, followsFolder } = await preview("a.txt");
			assert.deepStrictEqual(warnings.map(({ source, text }) => [source, text]), [["s", "Prerequisite typo of focus s does not exist."]]);
			assert.strictEqual(followsFolder, true);
		});
	});

	describe("in the report on all focus trees", () => {
		async function reported(): Promise<string[]> {
			await auditFocusTrees();
			return reports.join().split("\n").filter((line) => /^(##|-) /.test(line));
		}

		it("lists each once, under the file with the focus", async () => {
			files["a.txt"] = `focus_tree = { id = a shared_focus = s focus = { id = a_a x = 0 y = 0 mutually_exclusive = { focus = b_a focus = b_aa } } }`;
			files["b.txt"] = `focus_tree = { id = b shared_focus = s focus = { id = b_a x = 0 y = 0 } }`;
			files["shared.txt"] = "shared_focus = { id = s x = 8 y = 0 prerequisite = { focus = typo } }";
			assert.deepStrictEqual(await reported(), [
				`## ${folder}/a.txt`,
				"- `a_a` (`a`): Mutually exclusive focus b_aa of focus a_a does not exist.",
				`## ${folder}/shared.txt`,
				"- `s` (`<Shared focuses>`): Prerequisite typo of focus s does not exist.",
			]);
		});

		it("knows the game's own focuses without checking the game's files", async () => {
			files["a.txt"] = treeWith("prerequisite = { focus = from_game }");
			gameFiles["game.txt"] = `focus_tree = { focus = { id = from_game x = 0 y = 1 prerequisite = { focus = from_game_too } } focus = { id = from_game_too x = 0 y = 1 } }`;
			assert.deepStrictEqual(await reported(), []);
		});

		it("lists only the file that cannot be parsed when the focus is in there", async () => {
			files["a.txt"] = treeWith("prerequisite = { focus = lost }");
			files["broken.txt"] = "focus_tree = { focus = { id = lost } } }";
			const lines = await reported();
			assert.strictEqual(lines[0], `## ${folder}/broken.txt`);
			assert.match(lines[1]!, /^- Could not parse this file/);
			assert.strictEqual(lines.length, 2);
		});
	});
});
