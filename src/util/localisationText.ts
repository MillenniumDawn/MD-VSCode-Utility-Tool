// What a localisation value holds for the game rather than the reader: colour codes (§Y), text icons
// (£pol_power), escaped line breaks and quotes, and references to other keys ($KEY$).

// A value with none of these is returned as written. Previews look up thousands of keys.
const markupStart = /[§£$\\]/;

// An icon, then `$KEY$` or `$KEY|format$`, then a colour code, then an escape. The icon comes first so
// that `£GFX_$KEY$` goes as one piece. A name never starts with a digit: that is an amount of money.
const markup = /£(?!\d)(?:(?:\w*_)?\$[^$\s"\\]+\$|\w+)(?:\|(?:\d+|\$[^$\s"\\]+\$))?£?|\$([\w.-]+)(?:\|[^$\s"]*)?\$|§[A-Za-z0-9!]|\\([n"])/g;

const maxReferenceDepth = 10;
const maxReferenceCount = 256;
const maxReferencedCharacters = 64 * 1024;

// Stands where an icon was until the whole text is known, so that its spaces can be judged.
const iconGap = "\u{E000}";
const iconGaps = / *(?:\u{E000} *)+/gu;

// Mods set two costs apart with a few spaces, which a page would close up: `£treasury 1.2   £pol_power 35`.
const betweenCosts = /(?<=[\p{L}\p{N}%\])]) {2,}\u{E000}/gu;

/** In a cost, an icon says what the number after it is paid in. In a text it only decorates the words. */
export type LocalisationUse = "text" | "cost";

/** The value of `key` as a reader sees it. `lookup` answers the keys it refers to. */
export function toPlainLocalisation(
	key: string,
	value: string,
	lookup: (key: string) => string | undefined,
	use: LocalisationUse = "text",
): string {
	if (!markupStart.test(value)) {
		return value;
	}
	const text = closeIconGaps(expand(value, [key], lookup, () => iconGap));
	if (use === "text") {
		if (text.trim() === "") {
			return "";
		}
		if (hasWords(text)) {
			return text;
		}
	}
	const named = expand(value, [key], lookup, iconWords);
	const listed = use === "cost" ? named.replace(betweenCosts, ", ") : named;
	return hasWords(listed) ? listed.replaceAll(iconGap, " ").replace(/ {2,}/g, " ").trim() : text;
}

function hasWords(text: string): boolean {
	return /\p{L}/u.test(text.replace(/\$[^$]*\$|\[[^\]]*\]/g, ""));
}

// `£command_power 10` would otherwise read `10`, with nothing left to say ten of what.
function iconWords(icon: string): string {
	const name = /^£(?:GFX_)?(\w+?)(?:_texticon|_icons?)?(?:\|.*)?£?$/.exec(icon)?.[1];
	return name === undefined ? " " : iconGap + name.replace(/_/g, " ") + iconGap;
}

// `path` holds the keys being expanded, so a reference back into them stays as written. So does one
// that resolves to nothing, since the game fills many of them in while it runs. The budget is shared
// by every reference in a pass to bound work even when a key branches repeatedly at a shallow depth.
function expand(
	value: string,
	path: readonly string[],
	lookup: (key: string) => string | undefined,
	icon: (written: string) => string,
	budget = { references: maxReferenceCount, characters: maxReferencedCharacters },
): string {
	return value.replace(markup, (written: string, reference?: string, escaped?: string) => {
		if (escaped !== undefined) {
			return escaped === "n" ? "\n" : escaped;
		}
		if (reference === undefined) {
			return written.startsWith("£") ? icon(written) : "";
		}
		if (budget.references === 0 || path.length > maxReferenceDepth || path.includes(reference)) {
			return written;
		}
		const text = lookup(reference);
		if (text === undefined || text.length > budget.characters) {
			return written;
		}
		budget.references -= 1;
		budget.characters -= text.length;
		return expand(text, [...path, reference], lookup, icon, budget);
	});
}

// A removed icon takes its spaces with it at either end of a line, after a bracket and before
// punctuation, and elsewhere leaves one, so none is doubled or leading.
function closeIconGaps(text: string): string {
	return text.replace(iconGaps, (gap: string, at: number) => {
		const before = text[at - 1];
		const after = text[at + gap.length];
		const atEdge =
			before === undefined || before === "\n" || before === "(" || after === undefined || /[\n.,;:!?)]/.test(after);
		return atEdge || !gap.includes(" ") ? "" : " ";
	});
}
