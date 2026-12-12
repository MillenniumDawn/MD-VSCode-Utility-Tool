// After npm test: node scripts/bench-graphs.ts [common/decisions/file.txt ...]
// Time the graph transformations, not parsing, asset loading or DOM layout. Compare the hashes
// as well as the times: changing the order of cards or the path on an arrow changes the preview.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("../out-test/src/test/unit/setup");
require("../out-test/src/util/host").handOverHost({ workspace: { getConfiguration: () => ({}) } });
Object.assign(globalThis, {
	window: { addEventListener: () => undefined, __i18ntable: {} },
	acquireVsCodeApi: () => ({ getState: () => ({}) }),
});
const { parseHoi4File } = require("../out-test/src/hoiformat/hoiparser");
const { getDecisionsFromFile } = require("../out-test/src/previewdef/decision/schema");
const { buildDecisionGraphPayload } = require("../out-test/src/previewdef/decision/graph");
const { StyleTable } = require("../out-test/src/util/styletable");
const { filteredGraph, collapseCategories } = require("../out-test-webview/webviewsrc/decisiontree");
const events = require("../out-test-webview/webviewsrc/eventtree");
const { bridgeOverRemoved, skippedBySource } = require("../out-test-webview/webviewsrc/util/graphbridge");

function measure(label: string, run: () => unknown) {
	const result = run();
	const times: number[] = [];
	for (let i = 0; i < 15; i++) {
		const start = performance.now();
		run();
		times.push(performance.now() - start);
	}
	const median = times.sort((a, b) => a - b)[7];
	const output = JSON.stringify(result, (_, value) => value instanceof Map ? [...value] : value);
	console.log(label, median.toFixed(3), "ms", createHash("sha256").update(output).digest("hex"));
}

async function decisions(label: string, source: string) {
	const decisions = getDecisionsFromFile(parseHoi4File(source, ""), label);
	for (const category of decisions.categories) {
		for (const decision of category.decisions) {
			decision.icons = [];
		}
	}
	const graph = await buildDecisionGraphPayload({
		decisions, categories: {}, scriptedGuis: {}, guiWindows: {}, modifierDefinitions: {}, gfxFiles: [],
	}, new StyleTable());
	const folded = new Set(graph.roots.filter((_: string, i: number) => i % 2 === 0));
	console.log(label, graph.nodes.length, "nodes,", graph.edges.length, "edges");
	measure("  decisions", () => filteredGraph(graph, ["decisions"]));
	measure("  missions", () => filteredGraph(graph, ["missions"]));
	measure("  collapse alternate tabs", () => collapseCategories(graph, (id: string) => folded.has(id)));
}

const tabs = Array.from({ length: 200 }, (_, i) => `tab_${i} = {
	${Array.from({ length: 10 }, (_, j) => `step_${i}_${j} = {
		${j === 0 ? "days_mission_timeout = 10" : ""}
		complete_effect = { activate_mission = step_${i}_${j + 1} }
	}`).join("\n")}
}`);
await decisions("Generated", tabs.join("\n"));
for (const file of process.argv.slice(2)) {
	await decisions(file, readFileSync(file, "utf8"));
}

const nodes = Array.from({ length: 4000 }, (_, i) => ({ id: `e${i}`, kind: "event", major: true, width: 100, height: 50 }));
const roots = nodes.map(node => node.id);
const cycles = roots.map((from, i) => ({ from, to: roots[i ^ 1] }));
measure("Filter 4000 major events", () => events.filteredGraph({ nodes, roots, edges: [] }, ["major"]));
measure("Lay out 4000 roots", () => events.layoutGraph(nodes, [], roots));
measure("Lay out 2000 cycles", () => events.layoutGraph(nodes, cycles, []));

const path = new Map(roots.map((id, i) => [id, [{ to: roots[i + 1] ?? "end", skipped: [`x${i}`, `y${i}`] }]]));
measure("Bridge a long hidden chain", () => bridgeOverRemoved([{ from: "start", to: roots[0] }], (id: string) => path.has(id), path));
const calls = ["a", "b"].map(to => ({ from: "start", to, skipped: roots }));
measure("Collect skipped cards on two paths", () => skippedBySource(calls));
