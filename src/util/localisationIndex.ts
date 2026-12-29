import type * as vscode from "vscode";
import { host } from "./host";
import { getFlags } from "./featureflags";
import { IndexFile } from "./indexListing";
import { localize } from "./i18n";
import { FileSourceOptions } from "./fileloader";
import { readIndexFileContent, reportIndexParseFailure } from "./indexHalf";
import { createThreeHalfIndex } from "./indexFactory";
import { FilePrecedenceIndex } from "./filePrecedenceIndex";
import {
	defaultYmlSuffix,
	isoBySettingName,
	ymlSuffixByIso,
	ymlSuffixes,
} from "./locales";

type LocalisationData = Record<string, Record<string, string>>;

interface LocalisationHalf {
	/** The `l_*` languages this half holds. */
	readonly wanted: ReadonlySet<string>;
	languages: Record<string, FilePrecedenceIndex<string>>;
	/** Per file, the languages it has that are not held here. */
	unread: Map<string, string[]>;
}

// 5: only the languages a lookup can read, plus a null record for each other language of a file.
// Version 4 holds every language.
const LOC_CACHE_VERSION = 5;
const langSuffixPattern = ymlSuffixes.join("|");
const localisationFileFilter = new RegExp(
	`.*_(${langSuffixPattern})\\.yml$`,
	"i",
);

/**
 * One language of one .yml file, as one line of the cache. The file's keys are the entries' keys.
 * Null entries mark a language that was not wanted when the file was parsed; wanting it later
 * parses the file again.
 */
type LocCacheRecord = [
	langKey: string,
	filePath: string,
	entries: Record<string, string> | null,
];

function setEntries(
	{ languages }: LocalisationHalf,
	langKey: string,
	filePath: string,
	entries: Record<string, string>,
): void {
	(languages[langKey] ?? (languages[langKey] = new FilePrecedenceIndex())).setFile(filePath, entries);
}

/** The language previews are localised in: the setting's, else the editor's. */
function activeLanguage(): string {
	const setting = getFlags().previewLocalisation;
	return (setting ? isoBySettingName[setting] : undefined) ?? host().env.language;
}

function ymlSuffixFor(language: string): string {
	return ymlSuffixByIso[language.toLowerCase()] || defaultYmlSuffix;
}

const localisationIndex = createThreeHalfIndex<LocalisationHalf, LocCacheRecord>({
	name: "localisationIndex",
	message: localize("localisationIndex.building", "Building Localisation index..."),
	rebuildMessage: localize(
		"localisationIndex.workspace.building",
		"Building workspace localisation index...",
	),
	rebuildFailureMessage: "Building workspace localisation index failed.",
	enabled: () => getFlags().localisationIndex,
	roots: ["localisation"],
	filter: (relativePath) => localisationFileFilter.test(relativePath),
	extension: ".yml",
	cacheVersion: LOC_CACHE_VERSION,
	// The lookup's two languages: the active one and the English it falls back to.
	variant: () => [...new Set([defaultYmlSuffix, ymlSuffixFor(activeLanguage())])].join(),
	newHalf: (_source, variant) => ({ wanted: new Set(variant.split(",")), languages: {}, unread: new Map() }),
	recordFilePath: ([, file]) => file,
	recordNeedsParse: ({ wanted }, [langKey, , entries]) => entries === null && wanted.has(langKey),
	hydrate: (half, [langKey, filePath, entries], skipFiles) => {
		if (skipFiles.has(filePath)) {
			return;
		}
		if (entries !== null && half.wanted.has(langKey)) {
			setEntries(half, langKey, filePath, entries);
		} else {
			const unread = half.unread.get(filePath);
			if (unread) {
				unread.push(langKey);
			} else {
				half.unread.set(filePath, [langKey]);
			}
		}
	},
	parseFile: fillLocalisationItems,
	serialize: ({ languages, unread }) => [
		...Object.entries(languages).flatMap(([langKey, language]) =>
			language.records().map(({ file, entries }): LocCacheRecord => [langKey, file, entries])),
		...[...unread].flatMap(([file, langKeys]) =>
			langKeys.map((langKey): LocCacheRecord => [langKey, file, null])),
	],
	removeFile: ({ languages, unread }, relative) => {
		for (const language of Object.values(languages)) {
			language.removeFile(relative);
		}
		unread.delete(relative);
	},
	mergeFile: (workspace, parsed, relative) => {
		for (const [langKey, language] of Object.entries(parsed.languages)) {
			const record = language.records().find(record => record.file === relative);
			if (record) {
				setEntries(workspace, langKey, relative, record.entries);
			}
		}
		const unread = parsed.unread.get(relative);
		if (unread) {
			workspace.unread.set(relative, unread);
		}
	},
});

export async function getLocalisedTextQuick(
	localisationKey: string | undefined,
): Promise<string | undefined> {
	return getLocalisedText(localisationKey, activeLanguage());
}

/** Only the active language and English are indexed; any other language answers in English. */
export async function getLocalisedText(
	localisationKey: string | undefined,
	language: string,
): Promise<string | undefined> {
	if (!localisationKey) {
		return localisationKey;
	}

	if (!getFlags().localisationIndex) {
		return localisationKey ?? "";
	}

	await localisationIndex.ensureBuilt().catch(() => undefined);

	const langKey = ymlSuffixFor(language);
	const lookup = (key: string) =>
		lookupLocalisation(langKey, key) ??
		(langKey === defaultYmlSuffix ? undefined : lookupLocalisation(defaultYmlSuffix, key));
	const value = lookup(localisationKey);
	return value === undefined ? localisationKey : renderLocalisation(localisationKey, value, lookup);
}

function renderLocalisation(key: string, value: string, lookup: (key: string) => string | undefined): string {
	const resolving = new Set([key]);
	// Bound expansion even when a chain repeats the same reference several times per entry.
	let remainingReferences = 100;
	function render(text: string): string {
		return text.replace(
			/\\([n"\\])|§[A-Za-z!]|£[A-Za-z_][\w.-]*£?[ \t]*|\$([\w.-]+)(?:\|[^$\s]+)?\$/g,
			(markup: string, escaped: string | undefined, reference: string | undefined) => {
				if (escaped !== undefined) {
					return escaped === "n" ? " " : escaped;
				}
				if (reference === undefined) {
					return "";
				}
				if (resolving.has(reference) || remainingReferences === 0) {
					return markup;
				}
				const replacement = lookup(reference);
				if (replacement === undefined) {
					return markup;
				}
				remainingReferences--;
				resolving.add(reference);
				const rendered = render(replacement);
				resolving.delete(reference);
				return rendered;
			},
		);
	}
	return render(value);
}

/** The game's order: the working mod, then the mods it extends, then vanilla. */
function lookupLocalisation(
	langKey: string,
	localisationKey: string,
): string | undefined {
	return localisationIndex
		.inPrecedence()
		.map((half) => half.languages[langKey]?.index[localisationKey])
		.find((value) => value !== undefined);
}

/** Returns whether the file was read and parsed, so a re-index knows not to discard what it has. */
async function fillLocalisationItems(
	half: LocalisationHalf,
	localisationFile: IndexFile,
	options: FileSourceOptions,
): Promise<boolean> {
	const filePath = localisationFile.path;
	const fileBuffer = await readIndexFileContent(
		"Localisation index",
		localisationFile,
		options,
	);
	if (fileBuffer === undefined) {
		return false;
	}
	// The headers decide, not the file name. A file with nothing wanted is not even decoded. A value
	// that happens to contain a header only costs one spare parse.
	const present = ymlSuffixes.filter((langKey) => fileBuffer.includes(`${langKey}:`));
	const unread = present.filter((langKey) => !half.wanted.has(langKey));

	try {
		if (unread.length < present.length) {
			const localisations = parseLocalisation(fileBuffer.toString());
			for (const langKey of half.wanted) {
				const entries = localisations[langKey];
				if (entries) {
					setEntries(half, langKey, filePath, entries);
				}
			}
		}
		if (unread.length > 0) {
			half.unread.set(filePath, unread);
		} else {
			half.unread.delete(filePath);
		}
		return true;
	} catch (e) {
		reportIndexParseFailure(filePath, options, e);
		return false;
	}
}

const langHeaderRegex = /^\s*(l_[a-z_]+):\s*(?:#.*)?$/i;
// key: optional version number, then the greedy quoted value (preserves embedded quotes, ignores a trailing `# comment`).
const localisationEntryRegex = /^\s*([^\s:#][^:]*):\s*\d*\s*"(.*)"/;

// Parses a HOI4 localisation .yml line by line rather than round-tripping through a YAML parser.
// Each line is independent, so a single malformed entry (e.g. a value with no closing quote) is
// skipped on its own instead of corrupting every entry after it in the same file.
export function parseLocalisation(fileContent: string): LocalisationData {
	const result: LocalisationData = {};
	let currentLang: string | undefined;

	for (const rawLine of fileContent.split(/\r?\n/)) {
		const line = rawLine.replace(/^﻿/, "");
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("#")) {
			continue;
		}

		const headerMatch = langHeaderRegex.exec(line);
		if (headerMatch) {
			currentLang = headerMatch[1] ?? "l_english";
			if (!result[currentLang]) {
				result[currentLang] = {};
			}
			continue;
		}

		if (!currentLang) {
			continue;
		}

		const entryMatch = localisationEntryRegex.exec(line);
		if (entryMatch) {
			const key = entryMatch[1];
			const value = entryMatch[2];
			if (key !== undefined && value !== undefined) {
				const currentLanguage =
					result[currentLang] ?? (result[currentLang] = {});
				currentLanguage[key.trim()] = value;
			}
		}
	}

	return result;
}

export function registerLocalisationIndex(): vscode.Disposable {
	return localisationIndex.register();
}

// Test-only: clears memoized build state so isolated tests can exercise the lazy-build path.
export function __resetLocalisationIndexForTests(): void {
	localisationIndex.resetForTests();
}

// Test-only: exposes the incremental event handlers so tests can drive the build/event race directly.
export const __testHandlers = localisationIndex.handlers;
