import { UserError } from "../util/common";

/** A deterministic error in the supplied script text, not a missing or unreadable file. */
export class HoiSyntaxError extends UserError {}

export type NodeValue = string | number | Node[] | SymbolNode | null;

export interface Node {
	name: string | null;
	operator: string | null;
	value: NodeValue;
	valueAttachment: SymbolNode | null;
	valueAttachmentToken: Token | null;
	nameToken: Token | null;
	valueStartToken: Token | null;
	valueEndToken: Token | null;
}

export interface SymbolNode {
	name: string;
}

interface Tokenizer<T extends string> {
	peek: () => Token<T>;
	next: () => Token<T>;
	throw: (message: string, prev?: boolean) => never;
}

// These used to be `value.match(/^[,;]$/)`. A regex literal is a fresh RegExp object every time
// the expression is evaluated, and a matching `.match` allocates a result array on top, two or
// three times per node parsed -- to ask whether a one-character string is a separator.
function isSeparator(value: string): boolean {
	return value === "," || value === ";";
}

function isSeparatorOrClose(value: string): boolean {
	return value === "," || value === ";" || value === "}";
}

export interface Token<T extends string = string> {
	value: string;
	start: number;
	end: number;
	type: T;
}

function tokenizer(
	input: string,
	errorMessagePrefix: string = "",
): Tokenizer<HOITokenType> {
	tokenRegex.lastIndex = 0;
	let prevPos = 0;
	let pos = 0;
	let token: Token<HOITokenType> | null = null;
	let groups: RegExpExecArray | null = null;

	let lineLengthSums: number[] | null = null;

	function nextGroups() {
		prevPos = pos;
		do {
			groups = tokenRegex.exec(input);
			if (groups === null) {
				throwError("Invalid token");
			}

			const result = groups[1];
			if (result === undefined) {
				throwError("Invalid token");
			}
			// input = input.substr(groups[0].length);
			pos += groups[0].length;

			// Exactly one alternative matched, so the first group that is set names the type.
			let type: HOITokenType | undefined;
			for (let g = 0; g < tokenTypeByGroup.length; g++) {
				if (groups[g + 2] !== undefined) {
					type = tokenTypeByGroup[g];
					break;
				}
			}

			token = {
				value: result,
				start: pos - result.length,
				end: pos,
				type: type as HOITokenType,
			};
		} while (token?.type === "comment");
	}

	function peek(): Token<HOITokenType> {
		if (groups !== null) {
			return token!;
		}

		nextGroups();
		return token!;
	}

	function throwError(message: string, prev: boolean = false): never {
		const calculatePos = prev ? prevPos : pos;
		if (lineLengthSums === null) {
			let sum = 0;
			lineLengthSums = input
				.split("\n")
				.map((v) => v.length)
				.map((v) => (sum = sum + v + 1));
		}
		// The last sum is one past the end of the input, so a position always lands on a line.
		const sums = lineLengthSums;
		const line = sums.findIndex((v) => v > calculatePos);
		const column =
			line > 0 ? calculatePos - (sums[line - 1] ?? 0) : calculatePos;
		throw new HoiSyntaxError(
			errorMessagePrefix +
				message +
				` at (${line + 1}, ${column + 1}): ` +
				(input + "(EOF)").substring(
					calculatePos,
					Math.min(calculatePos + 30, input.length + 5),
				),
		);
	}

	return {
		peek,
		next: () => {
			const result = peek();
			groups = null;
			return result;
		},
		throw: throwError,
	};
}

type HOITokenType =
	| "comment"
	| "symbol"
	| "operator"
	| "string"
	| "date"
	| "number"
	| "unitnumber"
	| "eof";
const tokenRegexStrings: Record<HOITokenType, [string, number]> = {
	comment: ["#.*(?:[\\r\\n]|$)", 0],
	// A symbol may also be a negated bracket value, `-[?my_var]` or a meta_effect parameter `-[PP]`
	// (Millennium Dawn's common/decisions/Ukraine.txt). Numbers cannot start with `-[`, so `-1`,
	// `-.5` and `-10%` still lex as before. An apostrophe is allowed after the first character:
	// common/ai_equipment/FRA_naval.txt names a design `FRA_d'estienne_d'orves_class`.
	symbol: [
		"-\\[\\??[\\w:\\._@\\-\\^\\/\\u00A0-\\u024F|][\\w:\\._@\\-\\?\\^\\/\\u00A0-\\u024F|]*\\]" +
			"|(?:\\d+\\.)?[a-zA-Z_@\\[\\]][\\w:\\._@\\[\\]\\-\\?\\^\\/\\u00A0-\\u024F|']*",
		40,
	],
	// Two-character operators first: regex alternation takes the leftmost branch that matches, so
	// with the single-character class in front, `>=` only ever matched the `>` and left the `=` to
	// be read as the start of a value. `a >= 5` then failed to parse at all.
	operator: [">=|<=|!=|[={}<>;,]", 10],
	// A date, `1936.1.1` or `2030.1.1.1` with its hour. Tried ahead of `number`, which stops at the
	// second dot: `date > 1936.1.1` read as `1936.1` plus a stray `.1` node, and a
	// `1939.1.1 = { ... }` history block hung off a node named `.1`.
	date: ["\\d+(?:\\.\\d+){2,}", 45],
	// Backslashes belong only to the escape branch, so a missing quote cannot backtrack over pairs.
	// A final backslash is also valid before the closing quote (common in Windows paths).
	string: ['"(?:\\\\[\\s\\S]|[^"\\\\])*\\\\?"', 10],
	// The trailing dot is the game's own tolerance, not a nicety: Millennium Dawn writes
	// `nationalist_drift = 0.` in common/country_leader/00_traits.txt, and without it the whole file
	// -- every politician trait in the mod -- fails to tokenise. The full-fraction branch is still
	// first, so `2030.1` keeps its fraction. Hex is ahead of both: behind them, the `0` of
	// `color = 0xffffffff` was the whole number and `xffffffff` a stray entry after it.
	number: ["0x[0-9a-fA-F]+|[-+]?\\d*\\.\\d+|[-+]?\\d+\\.?", 50],
	unitnumber: ["(?:[-+]?\\d*\\.\\d+|[-+]?\\d+)(?:%%?)", 49],
	eof: ["$", 1000],
};

const tokenTypeEntries = Object.entries<[string, number]>(
	tokenRegexStrings,
).sort((a, b) => a[1][1] - b[1][1]);

/*
 * Numbered groups, not named ones. A regex with named groups makes V8 build a fresh object
 * holding every group on each exec, and recovering which alternative matched then meant a
 * linear search over that object. This is the innermost loop of every parse in the extension --
 * millions of tokens per index build -- so both costs are paid per token.
 *
 * Group 1 is the whole token; groups 2..n are the alternatives in the order below. None of the
 * sub-patterns capture (they all use `(?:...)`), so those indices stay fixed.
 */
const tokenTypeByGroup: HOITokenType[] = tokenTypeEntries.map(
	([name]) => name as HOITokenType,
);
const tokenRegex = new RegExp(
	"\\s*(" + tokenTypeEntries.map(([, [s]]) => `(${s})`).join("|") + ")",
	"y",
);

const stringEscapeRegex = /\\(["\\])/g;

export interface ParseOptions {
	/**
	 * When false, position Tokens (nameToken, value*Token) are not stored on the
	 * resulting nodes. Index builds only need names/values, not editor positions, so dropping the
	 * tokens substantially lowers peak RAM while parsing many files. Defaults to true.
	 */
	keepTokens?: boolean;
	/**
	 * When true, a block still open at the end of the file is closed there instead of failing the
	 * parse. The game reads files this way, and vanilla ships several. interface/powerbalanceview.gfx
	 * never closes its `spriteTypes`, and failing it lost every balance of power sprite. Four decision
	 * windows were lost the same way.
	 */
	closeBlocksAtEof?: boolean;
	/**
	 * Given the file's top-level nodes, whether to ignore one closing brace too many at the very end
	 * of the file. A block closed too early leaves the same brace behind, so only say yes when the
	 * nodes show that nothing was cut loose.
	 */
	allowExtraClose?: (root: Node[]) => boolean;
}

export function parseHoi4File(
	input: string,
	errorMessagePrefix: string = "",
	options: ParseOptions = {},
): Node {
	const keepTokens = options.keepTokens !== false;
	const tokens = tokenizer(input, errorMessagePrefix);
	const value = parseBlockContent(tokens, keepTokens, options.closeBlocksAtEof === true);

	// Only the end of the file or a closing brace too many ends the top level.
	const extraClose = tokens.peek().type !== "eof" && options.allowExtraClose?.(value) === true;
	if (extraClose) {
		tokens.next();
	}
	if (tokens.peek().type !== "eof") {
		// Past an allowed brace, `prev` still points the error at the brace.
		tokens.throw("File content can't be completely parsed", extraClose);
	}

	return {
		name: null,
		nameToken: null,
		operator: null,
		value,
		valueStartToken: null,
		valueEndToken: null,
		valueAttachment: null,
		valueAttachmentToken: null,
	};
}

/**
 * Resolves HOI4 script constants. Files (scripted GUI especially) define `@name = <number|string>`
 * at the top and reference `@name` in places like `size = { width = @MY_WIDTH }`. The parser keeps
 * `@name` as a symbol, so without this pass those numeric fields become undefined and the windows
 * collapse to zero size (issue: scripted GUI files showing nothing). This substitutes every
 * `@name` reference with its defined value, in place. Inline `@[ expr ]` expressions are left as-is.
 */
export function resolveScriptVariables(root: Node): Node {
	const constants: Record<string, number | string> = {};
	const collect = (node: Node) => {
		if (
			node.name &&
			node.name.startsWith("@") &&
			(typeof node.value === "number" || typeof node.value === "string")
		) {
			constants[node.name] = node.value;
		}
		if (Array.isArray(node.value)) {
			node.value.forEach(collect);
		}
	};
	collect(root);

	if (Object.keys(constants).length === 0) {
		return root;
	}

	const substitute = (node: Node) => {
		const value = node.value;
		if (Array.isArray(value)) {
			value.forEach(substitute);
		} else if (value !== null && typeof value === "object" && "name" in value) {
			const name = value.name;
			const constant = constants[name];
			if (name.startsWith("@") && constant !== undefined) {
				node.value = constant;
			}
		}
	};
	substitute(root);

	return root;
}

function parseNode(
	tokens: Tokenizer<HOITokenType>,
	keepTokens: boolean,
	closeBlocksAtEof: boolean,
): Node {
	const name = tokens.next();
	if (
		name.type !== "string" &&
		name.type !== "symbol" &&
		name.type !== "number" &&
		name.type !== "date"
	) {
		tokens.throw("Expect name to be symbol, string or number", true);
	}

	let nextToken = tokens.peek();
	if (nextToken.type !== "operator" || isSeparatorOrClose(nextToken.value)) {
		while (isSeparator(nextToken.value)) {
			tokens.next();
			nextToken = tokens.peek();
		}

		return {
			name: name.value,
			nameToken: keepTokens ? name : null,
			operator: null,
			value: null,
			valueStartToken: null,
			valueEndToken: null,
			valueAttachment: null,
			valueAttachmentToken: null,
		};
	}

	const operator = nextToken.value === "{" ? "=" : tokens.next().value;

	let valueAttachment: SymbolNode | null = null;
	let valueAttachmentToken: Token | null = null;
	let [value, valueStartToken, valueEndToken] = parseNodeValue(
		tokens,
		keepTokens,
		closeBlocksAtEof,
	);

	if (value !== null && typeof value === "object" && "name" in value) {
		const nextToken = tokens.peek();
		if (nextToken.value === "{") {
			valueAttachment = value;
			valueAttachmentToken = valueStartToken;
			[value, valueStartToken, valueEndToken] = parseNodeValue(
				tokens,
				keepTokens,
				closeBlocksAtEof,
			);
		}
	}

	let tailComma = tokens.peek();
	while (isSeparator(tailComma.value)) {
		tokens.next();
		tailComma = tokens.peek();
	}

	return {
		name: name.value,
		nameToken: keepTokens ? name : null,
		operator,
		value,
		valueStartToken: keepTokens ? valueStartToken : null,
		valueEndToken: keepTokens ? valueEndToken : null,
		valueAttachment,
		valueAttachmentToken: keepTokens ? valueAttachmentToken : null,
	};
}

function parseNodeValue(
	tokens: Tokenizer<HOITokenType>,
	keepTokens: boolean,
	closeBlocksAtEof: boolean,
): [NodeValue, Token<HOITokenType>, Token<HOITokenType>] {
	const nextToken = tokens.next();
	switch (nextToken.type) {
		case "string":
			return [
				nextToken.value
					.substr(1, nextToken.end - nextToken.start - 2)
					.replace(stringEscapeRegex, "$1"),
				nextToken,
				nextToken,
			];
		case "number":
			const nextTokenValue = nextToken.value;
			return [
				nextTokenValue.startsWith("0x")
					? parseInt(nextTokenValue.substr(2), 16)
					: parseFloat(nextTokenValue),
				nextToken,
				nextToken,
			];
		case "symbol":
		case "unitnumber":
		case "date":
			return [{ name: nextToken.value }, nextToken, nextToken];
		case "operator":
			if (nextToken.value === "{") {
				const result = parseBlockContent(tokens, keepTokens, closeBlocksAtEof);
				if (closeBlocksAtEof && tokens.peek().type === "eof") {
					return [result, nextToken, tokens.peek()];
				}
				const right = tokens.next();
				if (right.value !== "}") {
					tokens.throw("Expect a '}'", true);
				}
				return [result, nextToken, right];
			}
			break;
	}

	tokens.throw("Expect string, number, symbol, or {", true);
}

function parseBlockContent(
	tokens: Tokenizer<HOITokenType>,
	keepTokens: boolean,
	closeBlocksAtEof: boolean,
): Node[] {
	const nodes: Node[] = [];

	while (true) {
		const nextToken = tokens.peek();
		if (nextToken.type === "eof" || nextToken.value === "}") {
			break;
		}

		nodes.push(parseNode(tokens, keepTokens, closeBlocksAtEof));
	}

	return nodes;
}
