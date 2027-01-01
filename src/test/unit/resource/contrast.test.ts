import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

// A preview takes its colors from the theme, so whether a reader can see something is only known once
// a stylesheet and a theme come together. This works that out for the default themes of VS Code.

type Color = [red: number, green: number, blue: number, alpha: number];

const themeColors = ["editor-background", "editorWidget-background", "panel-border", "editor-foreground", "foreground", "descriptionForeground", "editor-findMatchBackground", "charts-orange"];
const themes: Record<string, string[]> = {
	"Dark Modern": ["#1f1f1f", "#202020", "#2b2b2b", "#cccccc", "#cccccc", "#9d9d9d", "#9e6a03", "#d18616"],
	"Light Modern": ["#ffffff", "#f8f8f8", "#e5e5e5", "#3b3b3b", "#3b3b3b", "#3b3b3b", "#a8ac94", "#d18616"],
	"Dark 2026": ["#121314", "#202122", "#2a2b2c", "#bbbebf", "#bfbfbf", "#8c8c8c", "rgba(39, 103, 130, 0.56)", "#cd861a"],
	"Light 2026": ["#ffffff", "#fafafd", "#f0f1f2", "#202020", "#202020", "#606060", "rgba(0, 105, 204, 0.25)", "#d18616"],
	"Dark+": ["#1e1e1e", "#252526", "rgba(128, 128, 128, 0.35)", "#d4d4d4", "#cccccc", "rgba(204, 204, 204, 0.7)", "#515c6a", "#d18616"],
	"Light+": ["#ffffff", "#f3f3f3", "rgba(128, 128, 128, 0.35)", "#000000", "#616161", "#717171", "#a8ac94", "#d18616"],
};

// In the order a page loads them.
const css = ["hoicard", "hoigraph", "eventtree", "decisiontree"]
	.map((name) => fs.readFileSync(path.resolve(__dirname, "../../../../../resource", `${name}.css`), "utf8"))
	.join("\n")
	.replace(/\/\*[^]*?\*\//g, "");

const rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
	selectors: selectors!.split(",").map((selector) => selector.trim()),
	style: Object.fromEntries([...body!.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name!, value!])),
}));

function styleOf(...selectors: string[]): Record<string, string> {
	return Object.assign({}, ...rules.filter((rule) => rule.selectors.some((selector) => selectors.includes(selector))).map((rule) => rule.style));
}

function parse(value: string, names: Record<string, string>): Color {
	const name = /^var\((--[\w-]+)(?:, (.*))?\)$/.exec(value);
	if (name) {
		return parse(names[name[1]!] ?? name[2]!, names);
	}
	const mix = /^color-mix\(in srgb, (.*) (\d+)%, (.*)\)$/.exec(value);
	if (mix) {
		const share = Number(mix[2]) / 100;
		const [a, b] = [parse(mix[1]!, names), parse(mix[3]!, names)];
		const alpha = a[3] * share + b[3] * (1 - share);
		const channel = (i: 0 | 1 | 2) => (a[i] * a[3] * share + b[i] * b[3] * (1 - share)) / alpha;
		return [channel(0), channel(1), channel(2), alpha];
	}
	const [red, green, blue, alpha = 1] = value.startsWith("#")
		? [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16))
		: value.match(/[\d.]+/g)!.map(Number);
	return [red!, green!, blue!, alpha];
}

function contrast(front: Color, back: Color): number {
	const luminance = (color: Color) => {
		const [red, green, blue] = color.slice(0, 3).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
		return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! + 0.05;
	};
	const [high, low] = [luminance(over(front, back)), luminance(back)].sort((a, b) => b - a);
	return high! / low!;
}

function over(front: Color, back: Color): Color {
	const channel = (i: 0 | 1 | 2) => front[i] * front[3] + back[i] * (1 - front[3]);
	return [channel(0), channel(1), channel(2), 1];
}

// `front` is one declaration, on an element that also has the custom properties of `inside`; `layers`
// is what is painted below it, from the page up.
function lowest(front: [selector: string, property: string], layers: string[], ...inside: string[]): number {
	return Math.min(...Object.values(themes).map((colors) => {
		const names = { ...styleOf(":root", ...inside), ...Object.fromEntries(themeColors.map((name, i) => [`--vscode-${name}`, colors[i]!])) };
		const back = layers.map((layer) => parse(layer, names)).reduce((below, layer) => over(layer, below));
		return contrast(parse(styleOf(front[0])[front[1]]!, names), back);
	}));
}

const page = "var(--vscode-editor-background)";
const card = styleOf(".ev-card")["background-color"]!;

describe("colors of the event and decision cards", () => {
	it("draws the lines between cards and the dots in front of options so that they can be seen", () => {
		assert.ok(lowest([".ev-edge", "stroke"], [page]) >= 3);
		assert.ok(lowest([".ev-marker", "background"], [page, card]) >= 3);
	});

	it("gives the lines from a category to its decisions no color of their own", () => {
		assert.deepStrictEqual(styleOf(".dec-edge-structural"), {});
	});

	it("keeps the text of the current search hit readable", () => {
		const hit = [".ev-card.ev-hit", ".ev-card.ev-hit-current"];
		const background = styleOf(...hit)["background"]!;

		assert.ok(lowest([".ev-sub", "color"], [page, background], ...hit) >= 3.5);
		assert.ok(lowest([".ev-id", "color"], [page, background], ...hit) >= 4.5);
	});

	it("keeps the Loop badge readable", () => {
		assert.ok(lowest([".ev-badge-loop", "color"], [page, card]) >= 4.5);
	});
});
