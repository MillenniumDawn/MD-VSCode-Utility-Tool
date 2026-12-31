import escapeRegExp from "lodash/escapeRegExp";
import { parseHoi4File } from "../../hoiformat/hoiparser";
import { mapLimit } from "../../util/common";
import { canSearchEverySource, listFileEntriesFromModOrHOI4, ModOrHoi4FileEntry, readFileFromModOrHOI4 } from "../../util/fileloader";
import { whenModDependenciesSettled } from "../../util/moddependencies";
import { extractFocusIds, holdsOnlySharedFocuses } from "./schema";

export const focusFolder = "common/national_focus";
const readConcurrency = 8;

/**
 * The focuses among `ids` that no focus file defines, `searched` being the files the caller has
 * looked through already. None while a mod or the game that could define one is not there to search.
 */
export async function findUndefinedFocuses(ids: ReadonlySet<string>, searched: readonly string[]): Promise<Set<string>> {
	if (ids.size === 0) {
		return new Set();
	}
	// Until then the parent mods are not all known, and a focus from one looks undefined.
	await whenModDependenciesSettled();
	if (!(await canSearchEverySource(focusFolder))) {
		return new Set();
	}
	const done = new Set(searched);
	const files = (await listFileEntriesFromModOrHOI4(focusFolder)).filter(({ relativePath }) =>
		relativePath.toLowerCase().endsWith(".txt") && !done.has(`${focusFolder}/${relativePath}`),
	);
	const missing = new Set(ids);
	await mapLimit(files, readConcurrency, async (file) => {
		if (missing.size > 0) {
			for (const id of await focusesDefinedIn(file, [...missing])) {
				missing.delete(id);
			}
		}
	});
	return missing;
}

/** Which of `ids` the file defines. One that cannot be read or parsed may define what it seems to. */
async function focusesDefinedIn({ relativePath, uri }: ModOrHoi4FileEntry, ids: string[]): Promise<string[]> {
	let text: string;
	try {
		text = (await readFileFromModOrHOI4(`${focusFolder}/${relativePath}`, undefined, uri))[0].toString();
	} catch {
		return ids;
	}
	// Parsing all the files would take seconds, and hardly any defines one of these.
	if (!seemsToDefine(text, ids)) {
		return [];
	}
	try {
		const defined = new Set(extractFocusIds(
			parseHoi4File(text, "", { keepTokens: false, allowExtraClose: holdsOnlySharedFocuses }),
		));
		return ids.filter((id) => defined.has(id));
	} catch {
		return ids.filter((id) => seemsToDefine(text, [id]));
	}
}

/** Whether the text says `id = <one of ids>` anywhere. A comment or an event can say that too. */
function seemsToDefine(text: string, ids: string[]): boolean {
	return new RegExp(`\\bid\\s*=\\s*"?(?:${ids.map(escapeRegExp).join("|")})(?!\\w)`, "i").test(text);
}
