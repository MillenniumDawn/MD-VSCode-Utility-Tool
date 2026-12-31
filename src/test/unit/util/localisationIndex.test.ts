import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { refreshFeatureFlags } from "../../../util/featureflags";
import {
	parseLocalisation,
	getLocalisedText,
	getLocalisedTextQuick,
	__resetLocalisationIndexForTests,
	__testHandlers,
} from "../../../util/localisationIndex";
import { clearParentModCache } from "../../../util/parentmods";
import { deferred, settle } from "../async";
import { IndexWorld, listed, useIndexWorld, workspaceFile } from "../indexes";

// The lazy build and the event handlers every index shares are in indexWatchers.test.ts.

function yml(...lines: string[]): Buffer {
	return Buffer.from(lines.join("\n"));
}

describe("util/localisationIndex", () => {
	beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
	afterEach(() => mock.timers.reset());
	describe("parseLocalisation", () => {
		it("parses entries with and without a version number", () => {
			const result = parseLocalisation(yml("l_english:", ' KEY_A:0 "value a"', ' KEY_B:3 "value b"', ' KEY_C: "value c"').toString());
			assert.deepStrictEqual(result.l_english, { KEY_A: "value a", KEY_B: "value b", KEY_C: "value c" });
		});

		// Regression for #26: a value with no closing quote used to poison every entry after it in
		// the same file when parsed through js-yaml.
		it("does not let a malformed entry (missing closing quote) corrupt later entries", () => {
			const result = parseLocalisation(
				yml("l_russian:", ' EYE_ALV_fascism_ADJ:0 "Великозёрск', ' EYE_KRV_neutrality:0 "Хестрайская Конфедерация"').toString(),
			);
			assert.strictEqual(result.l_russian?.EYE_KRV_neutrality, "Хестрайская Конфедерация");
			assert.strictEqual(result.l_russian?.EYE_ALV_fascism_ADJ, undefined);
		});

		it("preserves quotes embedded inside a value", () => {
			assert.strictEqual(parseLocalisation('l_english:\n KEY:0 "a "b" c"').l_english?.KEY, 'a "b" c');
		});

		it("ignores comment lines and blank lines", () => {
			const result = parseLocalisation(yml("# a comment", "l_english:", "", "   # indented comment", ' KEY:0 "value"').toString());
			assert.deepStrictEqual(result.l_english, { KEY: "value" });
		});

		it("does not capture a trailing comment into the value", () => {
			assert.strictEqual(parseLocalisation('l_english:\n KEY:0 "value" # trailing comment').l_english?.KEY, "value");
		});

		it("switches language buckets on each header", () => {
			const result = parseLocalisation(yml("l_english:", ' KEY:0 "english"', "l_russian:", ' KEY:0 "russian"').toString());
			assert.strictEqual(result.l_english?.KEY, "english");
			assert.strictEqual(result.l_russian?.KEY, "russian");
		});
	});

	describe("the index", () => {
		const world = useIndexWorld(__resetLocalisationIndexForTests, { localisationIndex: true });

		describe("multi-language files", () => {
			beforeEach(() => preview(world, "Russian"));

			const unrelatedContent = yml(
				"l_english:",
				' UNRELATED_ENGLISH:0 "unrelated English"',
				"l_russian:",
				' UNRELATED_RUSSIAN:0 "unrelated Russian"',
			);

			async function assertUnrelatedEntriesRemain(): Promise<void> {
				assert.strictEqual(await getLocalisedText("UNRELATED_ENGLISH", "en"), "unrelated English");
				assert.strictEqual(await getLocalisedText("UNRELATED_RUSSIAN", "ru"), "unrelated Russian");
			}

			async function assertMultiLanguageEntries(english: string, russian: string): Promise<void> {
				assert.strictEqual(await getLocalisedText("MULTI_ENGLISH_OLD", "en"), english);
				assert.strictEqual(await getLocalisedText("MULTI_RUSSIAN_OLD", "ru"), russian);
			}

			for (const multiLanguageFile of ["all_translations.yml", "all_translations_l_french.yml"]) {
				describe(multiLanguageFile, () => {
					const file = workspaceFile(`localisation/${multiLanguageFile}`);
					let multiLanguageContent: Buffer;

					beforeEach(async () => {
						multiLanguageContent = yml("l_english:", ' MULTI_ENGLISH_OLD:0 "old English"', "l_russian:", ' MULTI_RUSSIAN_OLD:0 "old Russian"');
						world.list = (_root, half) => (half === "workspace" ? listed(["unrelated_l_english.yml"]) : []);
						world.read = (relativePath) => (relativePath.endsWith(multiLanguageFile) ? multiLanguageContent : unrelatedContent);

						await assertUnrelatedEntriesRemain();
						__testHandlers.onCreateFiles({ files: [file] });
						mock.timers.tick(1000);
						await settle();
						await settle();
						await assertMultiLanguageEntries("old English", "old Russian");
					});

					it("removes every parsed language when the file is deleted", async () => {
						__testHandlers.onDeleteFiles({ files: [file] });
						mock.timers.tick(1000);
						await settle();

						await assertMultiLanguageEntries("MULTI_ENGLISH_OLD", "MULTI_RUSSIAN_OLD");
						await assertUnrelatedEntriesRemain();
					});

					it("clears prior languages when the file is re-indexed", async () => {
						multiLanguageContent = yml("l_russian:", ' MULTI_RUSSIAN_NEW:0 "new Russian"');
						__testHandlers.onCloseTextDocument({ uri: file, isDirty: true } as vscode.TextDocument);
						mock.timers.tick(1000);
						await settle();
						await settle();

						await assertMultiLanguageEntries("MULTI_ENGLISH_OLD", "MULTI_RUSSIAN_OLD");
						assert.strictEqual(await getLocalisedText("MULTI_RUSSIAN_NEW", "ru"), "new Russian");
						await assertUnrelatedEntriesRemain();
					});
				});
			}
		});

		// Three halves, looked up in the game's order: the working mod, then the mods it extends, then
		// vanilla. Each half here defines the same key in a differently named file, which is exactly
		// the case a single shared half decided by parse order.
		describe("parent mods", () => {
			const files: Record<string, Buffer> = {
				"localisation/vanilla_l_english.yml": yml("l_english:", ' SHARED:0 "vanilla"', ' VANILLA_ONLY:0 "vanilla only"'),
				"localisation/parent_l_english.yml": yml("l_english:", ' SHARED:0 "parent"', ' PARENT_ONLY:0 "parent only"'),
				"localisation/sub_l_english.yml": yml("l_english:", ' SHARED:0 "workspace"'),
			};
			let releaseParentRead: () => void;

			beforeEach(() => {
				useParent(world);
				const parentRead = deferred();
				releaseParentRead = () => parentRead.resolve();
				const names = { global: "vanilla_l_english.yml", parent: "parent_l_english.yml", workspace: "sub_l_english.yml" };
				world.list = (_root, half) => listed([names[half]]);
				world.read = async (relativePath) => {
					if (relativePath.endsWith("parent_l_english.yml")) {
						// The parent half parses last, so one shared half where the last write wins would
						// answer with the parent's text.
						await parentRead.promise;
					}
					return files[relativePath]!;
				};
			});

			it("answers from the working mod first, and from each half for the keys only it has", async () => {
				const lookup = getLocalisedText("SHARED", "en");
				await settle();
				releaseParentRead();

				assert.strictEqual(await lookup, "workspace");
				assert.strictEqual(await getLocalisedText("PARENT_ONLY", "en"), "parent only");
				assert.strictEqual(await getLocalisedText("VANILLA_ONLY", "en"), "vanilla only");
			});

			it("falls back to the parent once the workspace file that shadows it goes", async () => {
				releaseParentRead();
				assert.strictEqual(await getLocalisedText("SHARED", "en"), "workspace");

				__testHandlers.onDeleteFiles({ files: [workspaceFile("localisation/sub_l_english.yml")] });
				mock.timers.tick(1000);
				await settle();
				assert.strictEqual(await getLocalisedText("SHARED", "en"), "parent");
			});
		});

		describe("text as a reader sees it", () => {
			beforeEach(() => {
				world.list = (_root, half) => (half === "workspace" ? listed(["text_l_english.yml"]) : []);
			});

			function define(entries: Record<string, string>): void {
				const lines = Object.entries(entries).map(([key, value]) => ` ${key}:0 "${value}"`);
				world.read = () => yml("l_english:", ...lines);
			}

			const cases: [name: string, written: string, expected: string][] = [
				["drops colour codes", "§YStability§! drive", "Stability drive"],
				["drops an icon", "£stability_texticon Stability", "Stability"],
				["unescapes a line break", String.raw`Army Defense\n(Expert)`, "Army Defense\n(Expert)"],
				["unescapes a quote", String.raw`Revive \"Hammer and Sickle\" Plant`, 'Revive "Hammer and Sickle" Plant'],
				["drops an icon's frame and closing sign", "£mission_icons|1£ Build £trigger_no£Not now", "Build Not now"],
				["drops a frame the game fills in", "Level £level_icon|$FRAME$ reached", "Level reached"],
				["drops an icon the game names", "£GFX_$TAB$ Jump £$MODEL_IMAGE_NAME$", "Jump"],
				["drops icons in a row", "Gain +10% £stability_texticon £war_support_texticon", "Gain +10%"],
				["names the icons beside a bare number", "+10% £stability_texticon £war_support_texticon", "+10% stability war support"],
				["names what a cost is paid in", "£command_power 10   £GFX_treasury|2£ §Y1.5§!", "command power 10 treasury 1.5"],
				["leaves a bare number with no named icon alone", "§Y50§!  £$ICON$ (5)", "50 (5)"],
				["leaves one space where icons sat between words", "a £x £y b", "a b"],
				["leaves no space before punctuation", "Costs $COST|H$ £command_power.", "Costs $COST|H$."],
				["leaves no space inside a bracket", "(£victory_points£ 5 points £x)", "(5 points)"],
				["starts each line flush", String.raw`£x One\n£x Two £y\nThree`, "One\nTwo\nThree"],
				["ends an icon name at a colour code", "£pol_power§YPower§!", "Power"],
				["drops an icon inside a colour code", "§Y£pol_power §!text", "text"],
				["keeps money and section signs", "§§ 1, £500, £ Migration, $$1.00 billion, $[?debt|Y]", "§§ 1, £500, £ Migration, $$1.00 billion, $[?debt|Y]"],
				["keeps bracketed commands", "§Y[ROOT.GetName]§! and [?var|Y]", "[ROOT.GetName] and [?var|Y]"],
				["keeps a reference that resolves to nothing", "§Y$VALUE|H0$§! and $NOT_A_KEY$", "$VALUE|H0$ and $NOT_A_KEY$"],
				["leaves plain text alone", "Plain text, 100%  (really).", "Plain text, 100%  (really)."],
			];

			for (const [name, written, expected] of cases) {
				it(name, async () => {
					define({ KEY: written });
					assert.strictEqual(await getLocalisedText("KEY", "en"), expected);
				});
			}

			for (const [name, written, expected] of [
				["sets two costs apart", "£command_power  §Y10§!   £GFX_treasury|2£ §Y1.5§!", "command power 10, treasury 1.5"],
				["names an icon beside words as well", "£treasury 1.5% of GDP   £pol_power §Y25§!", "treasury 1.5% of GDP, pol power 25"],
				["sets apart what a value, a percentage or a bracket ends", "£a [?b|2]   £c 1%   £d 1 (x)   £e 2", "a [?b|2], c 1%, d 1 (x), e 2"],
				["puts no comma into a sentence", "Costs:   £pol_power 5 and £treasury  §Y1§!", "Costs: pol power 5 and treasury 1"],
				["names a lone icon", "£trigger_yes", "trigger yes"],
			]) {
				it(`${name} in a cost`, async () => {
					define({ KEY: written });
					assert.strictEqual(await getLocalisedTextQuick("KEY", "cost"), expected);
				});
			}

			it("replaces a reference with that key's text, through a chain", async () => {
				define({ KEY: "$FIRST$, $FIRST$", FIRST: "$SECOND|H$$SECOND$$EMPTY$", SECOND: "§Gok§!", EMPTY: "" });
				assert.strictEqual(await getLocalisedText("KEY", "en"), "okok, okok");
			});

			it("leaves a reference that loops back as written", async () => {
				define({ KEY: "k $A$", A: "a $B$", B: "b $A$ $KEY$" });
				assert.strictEqual(await getLocalisedText("KEY", "en"), "k a b $A$ $KEY$");
			});

			it("stops following a very long chain", async () => {
				define(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`K${i}`, `$K${i + 1}$`])));
				assert.strictEqual(await getLocalisedText("K0", "en"), "$K11$");
			});

			for (const [name, leaf, rendered] of [
				["plain text", "x", "x"],
				["numbers with icons", "£command_power 1 ", "command power 1 "],
			]) {
				it(`limits branching references in ${name}`, async () => {
					define({ KEY: "$A$$A$$A|H$", A: "$B$".repeat(5), B: "$C$".repeat(5), C: "$LEAF$".repeat(5), LEAF: leaf });
					const text = await getLocalisedText("KEY", "en");
					assert.ok(text);
					assert.ok(text.startsWith(rendered.repeat(125)));
					assert.ok(text.endsWith("$A|H$"));
				});
			}

			it("limits the combined length of referenced text, including nested references", async () => {
				const long = "x".repeat(48 * 1024);
				const suffix = " $LONG|H$ ok";
				define({ KEY: "$NESTED$ $LONG|H$ $SMALL$", NESTED: "$LONG$", LONG: long, SMALL: "ok" });
				const text = await getLocalisedText("KEY", "en");
				assert.strictEqual(text?.length, long.length + suffix.length);
				assert.strictEqual(text?.slice(0, long.length), long);
				assert.strictEqual(text?.slice(long.length), suffix);
			});

			it("answers nothing for a value that is only icons, also when another refers to it", async () => {
				define({ KEY: "$PREFIX$ Stability", PREFIX: "£stability_texticon", SPACED: String.raw`\n£x\n` });
				assert.strictEqual(await getLocalisedText("PREFIX", "en"), "");
				assert.strictEqual(await getLocalisedText("SPACED", "en"), "");
				assert.strictEqual(await getLocalisedText("KEY", "en"), "Stability");
			});

			it("gives back a key it cannot resolve exactly as it came", async () => {
				define({ A: "a" });
				const key = String.raw`§Y£x $A$\n\"`;
				assert.strictEqual(await getLocalisedText(key, "en"), key);
			});

			it("follows a reference in the preview's language, then English", async () => {
				preview(world, "Russian");
				world.read = () => yml(
					"l_english:",
					' ONLY_ENGLISH:0 "english"',
					' NAME:0 "name"',
					' TITLE:0 "§Y$NAME$§!"',
					"l_russian:",
					' NAME:0 "имя"',
					' KEY:0 "§Yпо-$ONLY_ENGLISH$§!"',
				);
				assert.strictEqual(await getLocalisedText("KEY", "ru"), "по-english");
				assert.strictEqual(await getLocalisedText("TITLE", "ru"), "имя");
			});

			it("follows a reference to the definition that wins across mods", async () => {
				useParent(world);
				const files = {
					global: yml("l_english:", ' KEY:0 "$NAME$"', ' NAME:0 "vanilla"'),
					parent: yml("l_english:", ' NAME:0 "parent"'),
					workspace: yml("l_english:", ' NAME:0 "§Gworking mod§!"'),
				};
				world.list = (_root, half) => listed([`${half}_l_english.yml`]);
				world.read = (_relativePath, half) => files[half];
				assert.strictEqual(await getLocalisedText("KEY", "en"), "working mod");
			});
		});

		describe("disk cache", () => {
			beforeEach(() => world.useDisk());

			// The cache writes are fire-and-forget behind the build promise, so a second build must wait
			// until the half's data file and the manifest written after it are both on disk.
			async function waitForCache(cacheName: string): Promise<void> {
				for (let i = 0; i < 100; i++) {
					if (
						world.disk.has(world.cacheFile(`${cacheName}.data.jsonl`)) &&
						world.disk.has(world.cacheFile(`${cacheName}.manifest.json`))
					) {
						return;
					}
					await settle();
				}
				throw new Error(`${cacheName} cache was never written`);
			}

			// What the next session starts from: an empty index over the same cache.
			function reload(): void {
				__resetLocalisationIndexForTests();
				clearParentModCache();
				refreshFeatureFlags();
			}

			// Regression for the warm parent-localisation cache: the parent half used to cache without
			// its per-file key map, so a warm build's hydrate had nothing to restore from. It restored
			// no parent keys and parsed no fresh files, leaving the parent half empty after every reload.
			describe("warm parent cache", () => {
				const reads = { global: 0, parent: 0, workspace: 0 };

				beforeEach(() => {
					useParent(world);
					Object.assign(reads, { global: 0, parent: 0, workspace: 0 });
					// The global and parent halves list one file each; the workspace half lists nothing.
					world.list = (_root, half) =>
						half === "global" ? listed(["global_l_english.yml"]) : half === "parent" ? listed(["parent_l_english.yml"]) : [];
					world.read = (_relativePath, half) => {
						reads[half]++;
						return half === "global"
							? yml("l_english:", ' GLOBAL_ONLY:0 "global only"')
							: yml("l_english:", ' PARENT_ONLY:0 "parent only"');
					};
				});

				it("cold build parses the parent file and saves its key with fileMap data", async () => {
					assert.strictEqual(await getLocalisedText("PARENT_ONLY", "en"), "parent only");
					assert.strictEqual(reads.parent, 1);
					await waitForCache("localisationIndex.parent.0");

					// The records, `[langKey, filePath, entries]`, then their count. The listing path
					// carries the localisation root, so match on the entries the file owns.
					const lines = Buffer.from(world.disk.get(world.cacheFile("localisationIndex.parent.0.data.jsonl"))!)
						.toString()
						.split("\n")
						.filter((line) => line !== "")
						.map((line) => JSON.parse(line));
					assert.strictEqual(lines.pop(), lines.length);
					assert.deepStrictEqual(
						lines.map(([langKey, , entries]) => [langKey, entries]),
						[["l_english", { PARENT_ONLY: "parent only" }]],
					);
				});

				it("warm build serves a global key from the cache without re-reading the global file", async () => {
					assert.strictEqual(await getLocalisedText("GLOBAL_ONLY", "en"), "global only");
					assert.strictEqual(reads.global, 1);
					await waitForCache("localisationIndex.global");

					reload();
					assert.strictEqual(await getLocalisedText("GLOBAL_ONLY", "en"), "global only");
					assert.strictEqual(reads.global, 1);
				});

				it("warm build serves the parent key from the cache without re-reading the parent file", async () => {
					assert.strictEqual(await getLocalisedText("PARENT_ONLY", "en"), "parent only");
					await waitForCache("localisationIndex.parent.0");

					reload();
					assert.strictEqual(await getLocalisedText("PARENT_ONLY", "en"), "parent only");
					// The whole point of the cache: the parent file was parsed by the cold build only.
					assert.strictEqual(reads.parent, 1);
				});
			});

			// A warm build parses the changed files only and takes the rest from the cache.
			describe("partial rebuild", () => {
				const first = "first_l_english.yml";
				const second = "second_l_english.yml";
				let files: Record<string, { content: Buffer; mtime: number }>;
				let parsed: string[];

				beforeEach(async () => {
					preview(world, "Russian");
					files = {
						[first]: { content: yml("l_english:", ' DUPLICATE:0 "first"', ' FIRST_ONLY:0 "first only"'), mtime: 1 },
						[second]: { content: yml("l_english:", ' DUPLICATE:0 "second"', "l_russian:", ' RUSSIAN:0 "russian"'), mtime: 1 },
					};
					parsed = [];
					world.list = (_root, half) =>
						half === "workspace" ? Object.entries(files).flatMap(([name, file]) => listed([name], file.mtime)) : [];
					world.read = (relativePath) => {
						const name = relativePath.slice(relativePath.lastIndexOf("/") + 1);
						parsed.push(name);
						return files[name]!.content;
					};
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "second");
					await world.drainCacheWrites();
					parsed = [];
				});

				function edit(name: string, ...lines: string[]): void {
					files[name] = { content: yml(...lines), mtime: 2 };
				}

				it("falls back to the shadowed definition when the winning file is removed", async () => {
					delete files[second];
					reload();
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "first");
					assert.strictEqual(await getLocalisedText("RUSSIAN", "ru"), "RUSSIAN");
					assert.deepStrictEqual(parsed, []);
				});

				it("parses only an edited shadowed file, and keeps its new text for later", async () => {
					edit(first, "l_english:", ' DUPLICATE:0 "edited first"', ' FIRST_ONLY:0 "edited"');
					reload();
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "second");
					assert.strictEqual(await getLocalisedText("FIRST_ONLY", "en"), "edited");
					assert.deepStrictEqual(parsed, [first]);

					await world.drainCacheWrites();
					delete files[second];
					reload();
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "edited first");
					assert.deepStrictEqual(parsed, [first]);
				});

				it("replaces every language block of an edited file", async () => {
					edit(second, "l_english:", ' DUPLICATE:0 "new second"');
					reload();
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "new second");
					assert.strictEqual(await getLocalisedText("RUSSIAN", "ru"), "RUSSIAN");
					assert.deepStrictEqual(parsed, [second]);
				});

				it("drops the old language's entries when a file's header changes between sessions", async () => {
					edit(second, "l_russian:", ' DUPLICATE:0 "russian second"');
					reload();
					assert.strictEqual(await getLocalisedText("DUPLICATE", "en"), "first");
					assert.strictEqual(await getLocalisedText("DUPLICATE", "ru"), "russian second");
					assert.strictEqual(await getLocalisedText("RUSSIAN", "ru"), "RUSSIAN");
				});
			});

			describe("indexed languages", () => {
				let files: Record<string, { content: Buffer; mtime: number }>;
				let parsed: string[];

				beforeEach(() => {
					const file = (...lines: string[]) => ({ content: yml(...lines), mtime: 1 });
					files = {
						"a_l_english.yml": file("l_english:", ' KEY:0 "english"'),
						"a_l_german.yml": file("l_german:", ' KEY:0 "german"'),
						"a_l_russian.yml": file("l_russian:", ' KEY:0 "russian"'),
					};
					parsed = [];
					world.list = (_root, half) =>
						half === "workspace" ? Object.entries(files).flatMap(([name, { mtime }]) => listed([name], mtime)) : [];
					world.read = (relativePath) => {
						const name = relativePath.slice(relativePath.lastIndexOf("/") + 1);
						parsed.push(name);
						return files[name]!.content;
					};
				});

				async function cachedLanguages(): Promise<string[]> {
					await world.drainCacheWrites();
					return Buffer.from(world.disk.get(world.cacheFile("localisationIndex.workspace.data.jsonl"))!)
						.toString()
						.trim()
						.split("\n")
						.slice(0, -1)
						.map((line) => JSON.parse(line))
						.filter(([, , entries]) => entries !== null)
						.map(([langKey]) => langKey)
						.sort();
				}

				async function lookup(language: string): Promise<string | undefined> {
					const text = await getLocalisedText("KEY", language);
					await world.drainCacheWrites();
					return text;
				}

				it("holds English and the active language only", async () => {
					preview(world, "Russian");
					assert.strictEqual(await lookup("ru"), "russian");
					assert.strictEqual(await lookup("de"), "english");
					assert.deepStrictEqual(await cachedLanguages(), ["l_english", "l_russian"]);
				});

				for (const nextSession of [false, true]) {
					it(`parses only the added language's files${nextSession ? " in the next session" : ""}, and serves no stale text on the way back`, async () => {
						const change = (setting: string) => {
							preview(world, setting);
							if (nextSession) { reload(); }
							parsed = [];
						};
						preview(world, "Russian");
						assert.strictEqual(await lookup("ru"), "russian");

						change("German");
						assert.strictEqual(await lookup("de"), "german");
						assert.strictEqual(await lookup("ru"), "english");
						assert.deepStrictEqual(parsed, ["a_l_german.yml"]);

						files["a_l_russian.yml"] = { content: yml("l_russian:", ' KEY:0 "new russian"'), mtime: 2 };
						change("Russian");
						assert.strictEqual(await lookup("ru"), "new russian");
						assert.strictEqual(await lookup("de"), "english");
						assert.deepStrictEqual(parsed, ["a_l_russian.yml"]);
					});
				}

				it("goes by the header, not the file name", async () => {
					files = {
						"b_l_french.yml": { content: yml("l_english:", ' KEY:0 "english in a French file"'), mtime: 1 },
						"b_l_english.yml": { content: yml("l_german:", ' KEY:0 "german in an English file"'), mtime: 1 },
					};
					assert.strictEqual(await lookup("en"), "english in a French file");
					preview(world, "German");
					assert.strictEqual(await lookup("de"), "german in an English file");
				});

				it("keeps unsaved edits through a language change", async () => {
					assert.strictEqual(await lookup("en"), "english");
					files["a_l_english.yml"]!.content = yml("l_english:", ' KEY:0 "unsaved"');
					world.textDocuments = [{ uri: workspaceFile("localisation/a_l_english.yml"), isDirty: true } as vscode.TextDocument];
					preview(world, "German");
					assert.strictEqual(await lookup("en"), "unsaved");
				});

				it("indexes English alone for an editor language the game does not have", async () => {
					preview(world, "Korean");
					assert.strictEqual(await lookup("ko"), "english");
					assert.deepStrictEqual(await cachedLanguages(), ["l_english"]);
				});
			});
		});
	});
});

function preview(world: IndexWorld, previewLocalisation: string): void {
	world.settings = { ...world.settings, previewLocalisation };
	refreshFeatureFlags();
}

function useParent(world: IndexWorld): void {
	world.settings = { localisationIndex: true, parentModPaths: ["D:/mods/parent"] };
	refreshFeatureFlags();
	clearParentModCache();
}
