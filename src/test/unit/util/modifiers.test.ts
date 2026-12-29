import * as assert from "node:assert";
import { mock } from "node:test";
import { CharactersLoader } from "../../../previewdef/character/loader";
import { DecisionsLoader } from "../../../previewdef/decision/loader";
import { IdeasLoader } from "../../../previewdef/idea/loader";
import * as fileloader from "../../../util/fileloader";
import * as localisationIndex from "../../../util/localisationIndex";
import { refreshFeatureFlags } from "../../../util/featureflags";
import { LoaderSession } from "../../../util/loader/loader";
import { Logger } from "../../../util/logger";
import { formatModifiers } from "../../../util/modifiers";
import { parse } from "../hoi";
import { fresh, handOver } from "../host";

const definitions = "common/modifier_definitions";
const configuredFolder = " common\\formats/ ";
const formats = "common/formats";
const override = "common/override.txt";

describe("modifier discovery in previews", () => {
	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({ modifierFormatFiles: [configuredFolder] }) } });
		refreshFeatureFlags();
		mock.method(fileloader, "getDescriptorCharacterTraitStructuralKeys", async () => []);
		mock.method(fileloader, "getDescriptorDecisionGfx", async () => []);
		mock.method(fileloader, "getDescriptorIdeaPlaceholderIcon", async () => []);
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
	});

	for (const [name, Loader, content] of [
		["character", CharactersLoader, "characters = { TST_person = {} }"],
		["decision", DecisionsLoader, "TST_category = { TST_decision = {} }"],
		["idea", IdeasLoader, "ideas = { country = { TST_idea = {} } }"],
	] as const) {
		it(`${name} discovers formats once per load and watches the files it actually used`, async () => {
			const loader = new Loader(`common/${name}s/TST.txt`, async () => content);
			let formatFile = "first.txt";
			// Naming the folder's file again must not undo the descriptor's precision override.
			const descriptor = mock.method(fileloader, "getDescriptorModifierFormatFiles", async () => [override, `${formats}/${formatFile}`]);
			mock.method(fileloader, "getFilePathFromModOrHOI4", async (file: string) =>
				file === override || file === `${formats}/${formatFile}` ? file : undefined,
			);
			const listed: string[] = [];
			mock.method(fileloader, "listFilesFromModOrHOI4", async (folder: string) => {
				if (folder !== definitions && folder !== formats) {
					return [];
				}
				listed.push(folder);
				return folder === definitions ? ["base.txt", "broken.txt"] : [formatFile, "notes.md", "broken.txt"];
			});
			mock.method(fileloader, "parseHoi4FileUncached", async (file: string) => {
				if (file.endsWith("/broken.txt")) {
					throw new Error("incomplete edit");
				}
				if (file === `${definitions}/base.txt`) {
					return parse("growth = { color_type = good precision = 2 }");
				}
				if (file === override) {
					return parse("growth = { precision = 0 }");
				}
				return parse(`growth = { precision = 1 postfix = ${file.endsWith("first.txt") ? "days" : "hours"} }`);
			});

			for (const force of [false, true]) {
				const { result, dependencies } = await loader.load(new LoaderSession(force));
				assert.deepStrictEqual(result.modifierDefinitions.growth, {
					valueType: "number", colorType: "good", precision: 0, postfix: force ? "hours" : "days",
				});
				const watched = dependencies.filter(path => path.startsWith(definitions) || path.startsWith(formats) || path === override);
				assert.deepStrictEqual(watched, [
					`${definitions}/base.txt`, `${definitions}/broken.txt`,
					`${formats}/${formatFile}`, `${formats}/broken.txt`, override, `${formats}/*`,
				]);
				assert.deepStrictEqual(listed, [definitions, formats]);
				assert.strictEqual(descriptor.mock.callCount(), 1);
				listed.length = 0;
				descriptor.mock.resetCalls();
				formatFile = "replacement.txt";
			}
		});
	}

	it("warns once for an empty folder and a missing descriptor file, and watches the folder", async () => {
		mock.method(fileloader, "getDescriptorModifierFormatFiles", async () => [override]);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async () => undefined);
		mock.method(fileloader, "listFilesFromModOrHOI4", async () => []);
		const warnings: string[] = [];
		mock.method(Logger, "warn", (message: string) => warnings.push(message));
		const loader = new IdeasLoader("common/ideas/TST.txt", async () => "ideas = {}");
		const { dependencies } = await loader.load(new LoaderSession(false));
		assert.ok(dependencies.includes(`${formats}/*`));
		assert.ok(!dependencies.includes(override));
		assert.strictEqual(warnings.length, 2);
		assert.ok(warnings[0].startsWith(`mdHoi4Utilities.modifierFormatFiles: "${configuredFolder}" contains no .txt files`));
		assert.ok(warnings[1].startsWith(`modifier_format_files in the .mod file: "${override}" is not in the mod`));
	});
});

describe("util/modifiers definition memo", () => {
	type ModifiersModule = typeof import("../../../util/modifiers");
	const base = `${definitions}/base.txt`;
	const formatFile = "common/format_a.txt";
	let contents: Map<string, string>;
	let versions: Map<string, number>;
	let configured: string[];
	let folderListing: string[];
	let parsed: string[];
	let tokenPaths: string[][];
	let loadModifierDefinitions: ModifiersModule["loadModifierDefinitions"];

	// What the editor reports for a saved file: a new modification time, and a new text to read.
	function edit(path: string, content: string): void {
		contents.set(path, content);
		versions.set(path, (versions.get(path) ?? 0) + 1);
	}

	beforeEach(() => {
		contents = new Map([
			[base, "growth = { color_type = good precision = 2 }"],
			[formatFile, "growth = { precision = 0 }"],
		]);
		versions = new Map([[base, 1], [formatFile, 1]]);
		configured = [formatFile, formats];
		folderListing = [];
		parsed = [];
		tokenPaths = [];

		handOver({ workspace: { getConfiguration: () => ({ modifierFormatFiles: configured }) } });
		mock.method(Logger, "warn", () => undefined);
		mock.method(fileloader, "getDescriptorModifierFormatFiles", async () => []);
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (file: string) => (contents.has(file) ? file : undefined));
		mock.method(fileloader, "listFilesFromModOrHOI4", async (folder: string) => {
			if (folder === definitions) {
				return ["base.txt"];
			}
			return folder === formats ? folderListing : [];
		});
		mock.method(fileloader, "parseHoi4FileUncached", async (path: string) => {
			parsed.push(path);
			return parse(contents.get(path) ?? "");
		});
		mock.method(fileloader, "hoiFilesExpiryToken", async (paths: string[]) => {
			tokenPaths.push(paths);
			return paths.map((path) => `${path}@${versions.get(path)}`).join("|");
		});
		// A copy with an empty memo, so no test starts from what an earlier one left behind.
		({ loadModifierDefinitions } = fresh<ModifiersModule>("../../util/modifiers"));
	});

	afterEach(() => {
		mock.restoreAll();
	});

	it("parses nothing on the second load, and still reports the folder it watches", async () => {
		const first = await loadModifierDefinitions();
		assert.deepStrictEqual(parsed, [base, formatFile]);
		assert.deepStrictEqual(first.files, [base, formatFile, `${formats}/*`]);

		parsed.length = 0;
		const second = await loadModifierDefinitions();
		assert.deepStrictEqual(parsed, []);
		assert.strictEqual(second, first);
		// A folder is watched, not read: it is no file for the expiry token to date.
		assert.ok(tokenPaths.length > 0);
		assert.ok(tokenPaths.every((paths) => !paths.includes(`${formats}/*`)));
	});

	it("picks up an edited definition file and an edited format file", async () => {
		assert.strictEqual((await loadModifierDefinitions()).definitions.growth?.colorType, "good");

		edit(base, "growth = { color_type = bad precision = 2 }");
		const edited = await loadModifierDefinitions();
		assert.strictEqual(edited.definitions.growth?.colorType, "bad");
		assert.strictEqual(edited.definitions.growth?.precision, 0);

		edit(formatFile, "growth = { precision = 1 }");
		assert.strictEqual((await loadModifierDefinitions()).definitions.growth?.precision, 1);

		parsed.length = 0;
		await loadModifierDefinitions();
		assert.deepStrictEqual(parsed, []);
	});

	it("picks up a changed modifierFormatFiles setting", async () => {
		assert.strictEqual((await loadModifierDefinitions()).definitions.growth?.precision, 0);

		configured = [];
		const loaded = await loadModifierDefinitions();
		assert.strictEqual(loaded.definitions.growth?.precision, 2);
		assert.deepStrictEqual(loaded.files, [base]);
	});

	it("picks up a format file created in a configured folder", async () => {
		assert.strictEqual((await loadModifierDefinitions()).definitions.growth?.postfix, "none");

		const created = `${formats}/new.txt`;
		edit(created, "growth = { postfix = days }");
		folderListing = ["new.txt"];
		const loaded = await loadModifierDefinitions();
		assert.strictEqual(loaded.definitions.growth?.postfix, "days");
		assert.deepStrictEqual(loaded.files, [base, formatFile, created, `${formats}/*`]);
	});
});

describe("util/modifiers names", () => {
	function useSettings(settings: Record<string, unknown>): void {
		handOver({ workspace: { getConfiguration: () => settings as never } });
		refreshFeatureFlags();
	}

	beforeEach(() => useSettings({ localisationIndex: true }));

	afterEach(() => {
		mock.restoreAll();
		useSettings({});
	});

	it("names a modifier from its key when its localisation is only icons", async () => {
		mock.method(localisationIndex, "getLocalisedTextQuick", async () => "");
		const [line] = await formatModifiers([{ key: "stability_factor", value: 0.1 }], {});
		assert.strictEqual(line?.name, "Stability Factor");
	});
});
