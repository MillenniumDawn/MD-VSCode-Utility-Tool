// Run npm run compile-ts on the base, then npm run pretest on the change.
// node scripts/bench-preview-lookups.ts [path/to/Millennium-Dawn]
// Compare event payloads, technology updates and warm idea-swap lookups without parsing, assets or the webview.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
require("../out-test/src/test/unit/setup");
const { parseHoi4File, resolveScriptVariables } = require("../out-test/src/hoiformat/hoiparser");
const { convertNodeToJson } = require("../out-test/src/hoiformat/schema");
const { guiFileSchema } = require("../out-test/src/hoiformat/gui");
const { getTechnologyTrees } = require("../out-test/src/previewdef/technology/schema");
const { getEvents } = require("../out-test/src/previewdef/event/schema");
const { eventsToGraph } = require("../out-test/src/previewdef/event/graph");
const { StyleTable } = require("../out-test/src/util/styletable");

// Stand in for the disk index only. Both builds still construct their own reverse lookup.
const records: Record<string, unknown> = {};
const builds = ["out", "out-test"].map(dir => {
	const src = createRequire(new URL(`../${dir}/src/extension.js`, import.meta.url));
	src("./util/host").handOverHost({ workspace: { getConfiguration: () => ({ ideaSwapIndex: true }) } });
	const factory = src("./util/indexFactory");
	const original = factory.createThreeHalfIndex;
	factory.createThreeHalfIndex = () => ({ ensureBuilt: async () => undefined, inPrecedence: () => [records] });
	const { getIdeaSwaps } = src("./util/ideaSwapIndex");
	factory.createThreeHalfIndex = original;
	return {
		getIdeaSwaps,
		events: src("./previewdef/event/graph").buildEventGraphPayload,
		technology: src("./previewdef/technology/contentbuilder").renderTechnologyFile,
	};
});

async function compare(label: string, run: (build: typeof builds[number]) => Promise<unknown>) {
	const hashes = [];
	for (const build of builds) {
		const result = await run(build);
		hashes.push(createHash("sha256").update(JSON.stringify(result)).digest("hex"));
	}
	if (hashes[0] !== hashes[1]) {
		throw new Error(`${label}: output changed`);
	}
	const times: number[][] = [[], []];
	for (let i = 0; i < 15; i++) {
		for (const index of i % 2 ? [1, 0] : [0, 1]) {
			const start = performance.now();
			await run(builds[index]);
			times[index].push(performance.now() - start);
		}
	}
	console.log(label, times.map(t => t.sort((a, b) => a - b)[7].toFixed(3)).join(" -> "), "ms", hashes[0]);
}

async function events(label: string, source: string) {
	const events = getEvents(parseHoi4File(source), label);
	const mainNamespaces = Object.keys(events.eventItemsByNamespace);
	const byId = Object.fromEntries(mainNamespaces.flatMap(ns =>
		events.eventItemsByNamespace[ns].map((event: { id: string }) => [event.id, event])));
	const graph = eventsToGraph(byId, mainNamespaces);
	if (!graph.length) {
		throw new Error(`${label}: no events`);
	}
	const loader = { events, mainNamespaces, gfxFiles: [], localizationDict: {} };
	await compare(label, build => build.events(graph, loader, new StyleTable()));
}

function gui(file: string, source: string) {
	return { file, data: convertNodeToJson(resolveScriptVariables(parseHoi4File(source)), guiFileSchema) };
}

async function technologies(label: string, source: string, guiFiles: ReturnType<typeof gui>[]) {
	const technologyTrees = getTechnologyTrees(parseHoi4File(source));
	const result = { technologyTrees, guiFiles, gfxFiles: [], countryTagsByFolder: {}, equipmentArchetypes: {} };
	const loader = { load: async () => ({ result }) };
	await compare(label, async build => {
		const page = await build.technology(loader, {}, {});
		if (!page.update?.data.contentHtml.includes("data-tech-id=")) {
			throw new Error(`${label}: no technologies`);
		}
		return page.update;
	});
}

const chain = Array.from({ length: 1200 }, (_, i) => `country_event = { id = test.${i}
	immediate = { country_event = test.${i + 1} } }`).join("\n");
for (const scope of ["USA", "FROM.FROM"]) {
	await events(`1200 calls, ${scope}`, `add_namespace = test\n${chain}
		country_event = { id = test.1200 immediate = { ${scope} = { country_event = test.end } } }`);
}
const folders = Array.from({ length: 80 }, (_, i) => `folder${i}`);
const roots = (folder: string) => Array.from({ length: 10 }, (_, i) => `${folder}_${i}`);
const source = folders.flatMap(folder => roots(folder).map(id => `${id} = { folder = { name = ${folder} } }`));
const views = folders.map(folder => `containerWindowType = { name = ${folder}
	${roots(folder).map(id => `gridBoxType = { name = ${id}_tree }`).join("\n")} }`);
const items = folders.map(folder => `containerWindowType = { name = techtree_${folder}_item }`);
await technologies("800 grids", `technologies = { ${source.join("\n")} }`, [gui("test.gui", `guiTypes = {
	containerWindowType = { name = countrytechtreeview ${views.join("\n")} } ${items.join("\n")} }`)]);

const mod = process.argv[2];
if (mod) {
	const read = (path: string) => readFileSync(join(mod, path), "utf8");
	for (const name of ["Poland", "Russia", "United States"]) {
		await events(name, read(`events/${name}.txt`));
	}
	const files = ["countrytechtreeview.gui", "countrydoctrinetreeview.gui"].map(file => gui(file, read(`interface/${file}`)));
	for (const name of ["infantry", "engineering", "industry"]) {
		await technologies(name, read(`common/technologies/${name}.txt`), files);
	}
}

// Feed both builds the same parsed swaps. The first lookup builds the reverse index before timing.
const { getIdeasFromFile } = require("../out-test/src/previewdef/idea/schema");
const { extractIdeaSwaps } = require("../out-test/src/util/ideaSwapIndex");
const queries = new Map<string, string[]>();
for (const [label, prefix, size] of [["chain", "chain", 600], ["fan-out", "hub", 20000]] as const) {
	const blocks = Array.from({ length: size }, (_, i) =>
		`swap_ideas = { remove_idea = ${prefix}${label === "chain" ? i : 0} add_idea = ${prefix}${i + 1} }`);
	records[`${label}.txt`] = extractIdeaSwaps(parseHoi4File(blocks.join("\n")));
	queries.set(`${size} swaps, ${label}`, [`${prefix}0`]);
}
if (mod) {
	for (const [focus, idea] of [["00_generic", "generic_ideas"], ["05_russia", "Russian"], ["05_usa", "united_states"]]) {
		const file = `common/national_focus/${focus}.txt`;
		records[file] = extractIdeaSwaps(parseHoi4File(readFileSync(join(mod, file), "utf8"), file));
		const path = `common/ideas/${idea}.txt`;
		const { categories } = getIdeasFromFile(parseHoi4File(readFileSync(join(mod, path), "utf8")), path);
		queries.set(idea, categories.flatMap((category: { ideas: { id: string }[] }) => category.ideas.map(item => item.id)));
	}
}
for (const [label, ids] of queries) {
	await compare(label, async build => {
		const result = await build.getIdeaSwaps(ids);
		if (!result.length) {
			throw new Error(`${label}: no swaps`);
		}
		return result;
	});
}
