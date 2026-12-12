import * as assert from "node:assert";
import { mock } from "node:test";
import { CharactersLoader } from "../../../previewdef/character/loader";
import { DecisionsLoader } from "../../../previewdef/decision/loader";
import { IdeasLoader } from "../../../previewdef/idea/loader";
import * as fileloader from "../../../util/fileloader";
import { refreshFeatureFlags } from "../../../util/featureflags";
import { LoaderSession } from "../../../util/loader/loader";
import { Logger } from "../../../util/logger";
import { parse } from "../hoi";
import { handOver } from "../host";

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
			mock.method(fileloader, "parseHoi4FileCached", async (file: string) => {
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
