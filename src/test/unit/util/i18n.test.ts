import * as assert from "assert";
import { loadI18n, localize } from "../../../util/i18n";

type Table = Record<string, string>;
type TableLoader = (locale: string) => Table | undefined;

const englishTable = { "boppreview.bop": "English translation" };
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
});
