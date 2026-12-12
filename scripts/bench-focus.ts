// After npm run pretest: node scripts/bench-focus.ts [--compare] [common/national_focus/file.txt ...]
// For --compare, run npm run compile-ts on the base revision first. Its out/ build runs
// alongside the current out-test/ build on the same parsed inputs.
// Include the shared files a tree imports. Time tree construction and validation, not parsing,
// loading the donors or drawing the preview. Hash the whole result, including warning order.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";

const require = createRequire(import.meta.url);
require("../out-test/src/test/unit/setup");
const { parseHoi4File } = require("../out-test/src/hoiformat/hoiparser");
const { convertFocusFileNodeToJson, getFocusTreeWithFocusFile } = require("../out-test/src/previewdef/focustree/schema");

const compare = process.argv[2] === "--compare";
const builds = [getFocusTreeWithFocusFile];
if (compare) {
	builds.unshift(require("../out/src/previewdef/focustree/schema").getFocusTreeWithFocusFile);
}

function parse(name: string, text: string) {
	const constants = {};
	const file = convertFocusFileNodeToJson(parseHoi4File(text, name), constants);
	const donors = getFocusTreeWithFocusFile({ ...file, focus_tree: [] }, [], name, constants, true);
	return { name, constants, file, donors };
}

function measure(input: ReturnType<typeof parse>, donors: unknown[] = []) {
	const { name, file, constants } = input;
	const runs = builds.map(build => {
		const run = () => build(file, donors, name, constants, true);
		const result = run();
		const hash = createHash("sha256").update(JSON.stringify(result)).digest("hex");
		const count = result.flatMap((tree: { focuses: object }) => Object.keys(tree.focuses)).length;
		return { run, hash, count, times: [] as number[] };
	});
	if (runs.some(r => r.hash !== runs[0].hash)) {
		throw new Error(`${name}: tree output changed`);
	}
	for (let i = 0; i < 15; i++) {
		for (const { run, times } of i % 2 ? runs : runs.toReversed()) {
			const start = performance.now();
			run();
			times.push(performance.now() - start);
		}
	}
	const medians = runs.map(({ times }) => times.sort((a, b) => a - b)[7].toFixed(3));
	console.log(name, runs[0].count, "focuses", medians.join(" -> "), "ms", runs[0].hash);
}

function chain(length: number, offset = "") {
	return Array.from({ length }, (_, i) => `focus = { id = f${i} y = 1 ${offset}
		${i ? `relative_position_id = f${i - 1}` : ""} }`);
}

function tree(name: string, blocks: string[]) {
	return parse(name, `focus_tree = { id = bench ${blocks.join("\n")} }`);
}

measure(tree("Parent first", chain(600)));
measure(tree("Child first", chain(1600).toReversed()));
measure(tree("Common anchors", [
	...chain(100, "offset = { x = 2 trigger = { has_focus_tree = bench } }"),
	...Array.from({ length: 800 }, (_, i) => `focus = { id = leaf${i} y = ${i + 1} relative_position_id = f99 }`),
]));
const roots = Array.from({ length: 150 }, (_, i) => `root${i}`);
const branches = roots.map((id, i) => {
	const children = Array.from({ length: 4 }, (_, j) =>
		`shared_focus = { id = ${id}_${j} y = ${i * 5 + j + 1} prerequisite = { focus = ${id} } }`,
	);
	return `shared_focus = { id = ${id} y = ${i * 5} }\n\t${children.join("\n")}`;
});
const shared = parse("shared", branches.join("\n"));
measure(tree("Many imports", roots.map(id => `shared_focus = ${id}`)), shared.donors);

const inputs = process.argv.slice(compare ? 3 : 2).map(path => parse(basename(path), readFileSync(path, "utf8")));
for (const input of inputs) {
	measure(input, inputs.filter(other => other !== input).flatMap(other => other.donors));
}
