import { error } from "./debug";
import { fillPlaceholders, jsonForScript } from "./common";
import { __table } from "../../i18n/en";

let table: Record<string, string> = {};

export function loadI18n(
	locale?: string,
	tableLoader = tryLoadTable,
) {
	if (locale === undefined) {
		try {
			const config: unknown = JSON.parse(process.env.VSCODE_NLS_CONFIG || "{}");
			if (config && typeof config === "object" && "locale" in config && typeof config.locale === "string" && config.locale.trim() !== "") {
				locale = config.locale;
			}
		} catch {
			// The editor's locale is optional; malformed host configuration falls back to English.
		}
	}
	locale = locale ?? "en";
	const splitLocale = locale.split("-");

	table =
		tableLoader(locale) ??
		(splitLocale.length > 1 && splitLocale[0] !== undefined
			? tableLoader(splitLocale[0])
			: undefined) ??
		{};
}

// A locale with no bundled table (an unsupported language, or a regional one like ko-kr whose base
// table loads next) is not a failure and logs nothing. Only a table that is listed and throws is.
export function findTable(
	locale: string,
	available: readonly string[],
	load: (key: string) => { default: unknown },
	report: (cause: unknown) => void = error,
): Record<string, string> | undefined {
	const key = "./" + locale + ".ts";
	if (!available.includes(key)) {
		return undefined;
	}
	try {
		return load(key).default as Record<string, string>;
	} catch (e) {
		report(e);
		return undefined;
	}
}

function tryLoadTable(locale: string): Record<string, string> | undefined {
	try {
		// require.context is a webpack-only API. The build step replaces this call, but plain
		// tsc + Node don't know about it, so cast through unknown to keep the type checker
		// happy. The whole expression is wrapped in try/catch and never invoked at test time.
		const requireContext = (
			require as unknown as {
				context(
					directory: string,
					recursive: boolean,
					regex: RegExp,
				): ((request: string) => { default: unknown }) & { keys(): string[] };
			}
		).context("../../i18n", false, /\/(?!template)[\w-]*\.ts$/);
		return findTable(locale, requireContext.keys(), requireContext);
	} catch (e) {
		error(e);
	}
	return undefined;
}

export function localize(
	// No "TODO" escape hatch: it widened the key type so a message could be written without adding
	// it to the tables, and six of them were. `key in table` was then always false for those, so
	// they could never be translated and no tooling noticed.
	key: keyof typeof __table,
	message: string,
	...args: unknown[]
): string {
	if (key in table) {
		message = table[key] ?? message;
	}
	return fillPlaceholders(message, args);
}

export function localizeText(text: string): string {
	return text.replace(/%(.*?)(?:\|(.*?))?%/g, (substr, key, message) => {
		if (substr === "%%") {
			return "%";
		}

		if (!key) {
			return substr;
		}

		if (!message) {
			message = key;
		}

		return localize(key, message);
	});
}

export function i18nTableAsScript(): string {
	return "window.__i18ntable = " + jsonForScript(table) + ";";
}
