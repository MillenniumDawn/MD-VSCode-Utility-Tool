import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { findTable, i18nTableAsScript, loadI18n, localize } from "../../../util/i18n";

type Table = Record<string, string>;
type TableLoader = (locale: string) => Table | undefined;

const englishTable = { "boppreview.bop": "English translation" };
const repoRoot = path.resolve(__dirname, "../../../../..");
const originalConfig = process.env.VSCODE_NLS_CONFIG;

describe("util/i18n", () => {
	afterEach(() => {
		if (originalConfig === undefined) {
			delete process.env.VSCODE_NLS_CONFIG;
		} else {
			process.env.VSCODE_NLS_CONFIG = originalConfig;
		}
		loadI18n("en", () => undefined);
	});

	for (const [description, config] of [
		["missing", undefined],
		["invalid JSON", "{"],
		["null", "null"],
		["a non-string locale", '{"locale":42}'],
		["a blank locale", '{"locale":" "}'],
	] as const) {
		it(`uses English when host configuration is ${description}`, () => {
			if (config === undefined) {
				delete process.env.VSCODE_NLS_CONFIG;
			} else {
				process.env.VSCODE_NLS_CONFIG = config;
			}
			const calls: string[] = [];
			const loader: TableLoader = (locale) => {
				calls.push(locale);
				return locale === "en" ? englishTable : undefined;
			};

			loadI18n(undefined, loader);

			assert.deepStrictEqual(calls, ["en"]);
			assert.strictEqual(localize("boppreview.bop", "fallback"), "English translation");
		});
	}

	it("honors an explicit non-English locale without parsing invalid host configuration", () => {
		process.env.VSCODE_NLS_CONFIG = "{";
		const calls: string[] = [];
		const loader: TableLoader = (locale) => {
			calls.push(locale);
			return locale === "fr" ? { "boppreview.bop": "Traduction française" } : undefined;
		};

		loadI18n("fr", loader);

		assert.deepStrictEqual(calls, ["fr"]);
		assert.strictEqual(localize("boppreview.bop", "fallback"), "Traduction française");
	});

	it("falls back from a regional host locale to its base translation table", () => {
		process.env.VSCODE_NLS_CONFIG = '{"locale":"pt-BR"}';
		const calls: string[] = [];
		const loader: TableLoader = (locale) => {
			calls.push(locale);
			return locale === "pt" ? { "boppreview.bop": "Tradução portuguesa" } : undefined;
		};

		loadI18n(undefined, loader);

		assert.deepStrictEqual(calls, ["pt-BR", "pt"]);
		assert.strictEqual(localize("boppreview.bop", "fallback"), "Tradução portuguesa");
	});

	describe("findTable", () => {
		const available = ["./en.ts", "./ko.ts", "./broken.ts"];
		const koTable = { "boppreview.bop": "한국어" };

		function lookup(locale: string) {
			const reported: unknown[] = [];
			const loaded: string[] = [];
			const table = findTable(
				locale,
				available,
				(key) => {
					loaded.push(key);
					if (key === "./broken.ts") {
						throw new Error("syntax error in table");
					}
					return { default: key === "./ko.ts" ? koTable : englishTable };
				},
				(cause) => reported.push(cause),
			);
			return { table, reported, loaded };
		}

		it("returns a listed table and logs nothing", () => {
			const { table, reported, loaded } = lookup("ko");

			assert.strictEqual(table, koTable);
			assert.deepStrictEqual(loaded, ["./ko.ts"]);
			assert.deepStrictEqual(reported, []);
		});

		for (const locale of ["fr", "ko-kr", "template", "../ko"]) {
			it(`logs nothing and loads nothing for ${locale}, which has no table`, () => {
				const { table, reported, loaded } = lookup(locale);

				assert.strictEqual(table, undefined);
				assert.deepStrictEqual(loaded, []);
				assert.deepStrictEqual(reported, []);
			});
		}

		it("logs an error when a listed table throws while loading", () => {
			const { table, reported } = lookup("broken");

			assert.strictEqual(table, undefined);
			assert.strictEqual(reported.length, 1);
			assert.strictEqual((reported[0] as Error).message, "syntax error in table");
		});

		it("falls back from ko-kr to ko without logging", () => {
			const reported: unknown[] = [];
			loadI18n("ko-kr", (locale) =>
				findTable(locale, available, () => ({ default: koTable }), (cause) => reported.push(cause)),
			);

			assert.strictEqual(localize("boppreview.bop", "fallback"), "한국어");
			assert.deepStrictEqual(reported, []);
		});
	});

	describe("bundled tables", () => {
		// What webpack's require.context lists for the literal pattern in util/i18n.ts: every
		// i18n/*.ts except template.
		const available = fs
			.readdirSync(path.join(repoRoot, "i18n"))
			.filter((file) => file.endsWith(".ts") && file !== "template.ts")
			.map((file) => `./${file}`);
		const locales = fs
			.readdirSync(repoRoot)
			.filter((file) => /^package\.nls(\..+)?\.json$/.test(file))
			.map((file) => {
				const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, file), "utf8")) as Record<string, string>;
				return { file, locale: manifest["hoi4modutilities.locale"] };
			});
		const loadBundled = (key: string) =>
			require(path.join(repoRoot, "out-test/i18n", key.replace(/\.ts$/, ".js"))) as { default: unknown };

		it("lists the shipped tables", () => {
			assert.ok(available.includes("./en.ts"));
			assert.ok(available.includes("./ko.ts"));
			assert.ok(locales.some(({ locale }) => locale === "ko-kr"));
		});

		for (const { file, locale } of locales) {
			it(`loads the table for the ${locale} locale of ${file} without logging an error`, () => {
				assert.strictEqual(typeof locale, "string");
				const reported: unknown[] = [];

				loadI18n(locale, (candidate) => findTable(candidate, available, loadBundled, (cause) => reported.push(cause)));

				assert.deepStrictEqual(reported, []);
				assert.notStrictEqual(i18nTableAsScript(), "window.__i18ntable = {};");
			});
		}
	});
});
