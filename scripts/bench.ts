// Micro-benchmarks for the hot paths an audit touches.
//
// These are the paths that run over millions of tokens (the tokenizer), over every condition
// leaf in a file (condition extraction), over every CSS rule and every escaped string in a
// render, and over every pixel of a province bitmap or a texture. None of them are covered by
// a timing assertion anywhere else, so a regression in one is invisible until someone reports
// the editor feeling slow.
//
// Run:   npm run bench
// Needs: out-test/ (npm run compile-test), because that build also carries the vscode stub
//        the render and world-map modules need in order to load outside the extension host.
//
// Fixture data is generated, so the numbers are comparable between machines only against
// themselves. Compare a before and an after on one machine; do not compare across machines.
// Point BENCH_FOCUS_FILE at a real focus file to run the parser and condition scenarios over
// mod content instead of the generated stand-in, and BENCH_PROVINCES_BMP at a real
// map/provinces.bmp to run the province color and full-map edge passes over a real map.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { createRequire } from 'node:module';
import { describeFixture, report, type Sample } from './bench-report.ts';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(import.meta.dirname, '..');
const outDir = path.join(repoRoot, 'out-test', 'src');

if (!fs.existsSync(outDir)) {
	console.error('out-test/ is missing. Run `npm run compile-test` first.');
	process.exit(1);
}

// Installs the `vscode` module stub and the compile-time globals. Must come before any
// require of a compiled source file.
require('../out-test/src/test/_vscode_stub.js');

const { parseHoi4File } = require('../out-test/src/hoiformat/hoiparser.js');
const { extractConditionValue } = require('../out-test/src/hoiformat/condition.js');
const { countryScope } = require('../out-test/src/hoiformat/scope.js');
const { htmlEscape } = require('../out-test/src/util/html.js');
const { StyleTable } = require('../out-test/src/util/styletable.js');
const { fillEdges, getProvincesByPosition } = require('../out-test/src/previewdef/worldmap/loader/provincebmp.js');
const { checkStatesContiguous } = require('../out-test/src/previewdef/worldmap/loader/supplyarea.js');
const { parseBmp } = require('../out-test/src/util/image/bmp/bmpparser.js');
const { DDS } = require('../out-test/src/util/image/dds/dds.js');
const { PNG } = require('pngjs');

// --- fixtures ---------------------------------------------------------------------------

// A focus file shaped like the ones that make a preview slow: many focuses, each with a
// nested trigger block, and a mix of scope changes so tryMoveScope is exercised per node.
//
// The conditions are deliberately *distinct* per focus. Repeating a handful of flags across
// every focus saturates the shared expression accumulator at a few dozen entries and hides
// the cost of scanning it, which is not what a real tree looks like: focuses gate on their
// own flags, their own tags and their own techs, so the accumulator grows with the file.
function generateFocusFile(focusCount: number) {
	const parts = ['focus_tree = {', '\tid = bench_tree'];
	for (let i = 0; i < focusCount; i++) {
		parts.push(
			`\tfocus = {`,
			`\t\tid = bench_focus_${i}`,
			`\t\ticon = GFX_goal_generic_${i % 40}`,
			`\t\tx = ${i % 20}`,
			`\t\ty = ${Math.floor(i / 20)}`,
			`\t\tcost = 10`,
			`\t\tprerequisite = { focus = bench_focus_${Math.max(0, i - 1)} }`,
			`\t\tavailable = {`,
			`\t\t\tOR = {`,
			`\t\t\t\thas_country_flag = bench_flag_${i}`,
			`\t\t\t\tAND = {`,
			`\t\t\t\t\thas_government = bench_gov_${i}`,
			`\t\t\t\t\tNOT = { has_war_with = bench_target_${i} }`,
			`\t\t\t\t}`,
			`\t\t\t\tany_owned_state = { is_core_of = ROOT compare = ${i} }`,
			`\t\t\t}`,
			`\t\t\thas_tech = bench_tech_${i}`,
			`\t\t}`,
			`\t\tcompletion_reward = {`,
			`\t\t\tadd_political_power = ${50 + (i % 100)}`,
			`\t\t\tevery_owned_state = { add_extra_state_shared_building_slots = 1 }`,
			`\t\t}`,
			`\t}`,
		);
	}
	parts.push('}');
	return parts.join('\n');
}

function loadFocusSource() {
	const override = process.env.BENCH_FOCUS_FILE;
	if (override) {
		if (!fs.existsSync(override)) {
			console.error(`BENCH_FOCUS_FILE does not exist: ${override}`);
			process.exit(1);
		}
		return { label: path.basename(override), text: fs.readFileSync(override, 'utf8') };
	}
	return { label: 'generated (600 focuses)', text: generateFocusFile(600) };
}

// A province bitmap small enough to run in a second but shaped like a real one: irregular
// blobs, so borders are long and concatEdges has real paths to join rather than 4-segment
// squares.
function generateProvinceGrid(width: number, height: number, provinceSize: number) {
	const colorByPosition = new Uint32Array(width * height);
	const colorToProvince: Record<number, { color: number; warnings: unknown[] }> = {};
	const provinces = [];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			// Offset every other band so province edges are ragged rather than a clean grid.
			const band = Math.floor(y / provinceSize);
			const shift = (band % 2) * Math.floor(provinceSize / 2);
			const cell = Math.floor((x + shift) / provinceSize);
			const color = band * 4096 + cell + 1;
			colorByPosition[y * width + x] = color;
			if (colorToProvince[color] === undefined) {
				const province = { color, warnings: [] };
				colorToProvince[color] = province;
				provinces.push(province);
			}
		}
	}
	return { provinces, colorToProvince, colorByPosition, width, height };
}

// A 24-bit bitmap the size of the game's map, or the file BENCH_PROVINCES_BMP names.
function loadProvinceBmp() {
	const override = process.env.BENCH_PROVINCES_BMP;
	if (override) {
		const buffer = fs.readFileSync(override);
		const image = parseBmp(buffer.buffer, buffer.byteOffset);
		return { label: `${path.basename(override)} ${image.width}x${image.height}`, image, bytes: buffer };
	}
	const width = 5632;
	const height = 2048;
	const grid = generateProvinceGrid(width, height, 24);
	const data = Buffer.alloc(width * height * 3);
	grid.colorByPosition.forEach((color, i) => {
		data[i * 3] = color & 0xff;
		data[i * 3 + 1] = (color >> 8) & 0xff;
		data[i * 3 + 2] = color >> 16;
	});
	return {
		label: `generated ${width}x${height}, ${grid.provinces.length} provinces`,
		bytes: data,
		image: { width, height, bitsPerPixel: 24, bytesPerRow: width * 3, data },
	};
}

// A square DDS texture, block-compressed when given a FourCC and A8R8G8B8 otherwise. The bytes
// are noise: what a decode costs depends on how many pixels there are, not on what they show.
function generateDds(size: number, fourCC?: string) {
	const dataLength = fourCC ? (size / 4) * (size / 4) * 16 : size * size * 4;
	const buf = Buffer.alloc(128 + dataLength);
	buf.write('DDS ', 0, 'ascii');
	buf.writeUInt32LE(124, 4);
	buf.writeUInt32LE(0x1007, 8);
	buf.writeUInt32LE(size, 12);
	buf.writeUInt32LE(size, 16);
	buf.writeUInt32LE(32, 76);
	if (fourCC) {
		buf.writeUInt32LE(0x4, 80);
		buf.write(fourCC, 84, 'ascii');
	} else {
		buf.writeUInt32LE(0x41, 80);
		buf.writeUInt32LE(32, 88);
		buf.writeUInt32LE(0x00ff0000, 92);
		buf.writeUInt32LE(0x0000ff00, 96);
		buf.writeUInt32LE(0x000000ff, 100);
		buf.writeUInt32LE(0xff000000, 104);
	}
	buf.writeUInt32LE(0x1000, 108);
	let seed = 1;
	for (let i = 128; i < buf.length; i++) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		buf[i] = seed >> 16;
	}
	return buf;
}

// --- timing -----------------------------------------------------------------------------

const results: Sample['results'] = [];

async function bench(name: string, detail: string, iterations: number, fn: () => void | Promise<unknown>, options: { gc?: boolean } = {}) {
	const firstCall = process.hrtime.bigint();
	await fn();
	const cold = Number(process.hrtime.bigint() - firstCall) / 1e6;
	const profiler = options.gc ? new v8.GCProfiler() : undefined;
	profiler?.start();
	const started = process.hrtime.bigint();
	for (let i = 0; i < iterations; i++) {
		await fn();
	}
	const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
	const gcStats = profiler?.stop();
	const gc = gcStats ? gcStats.statistics.length / iterations : undefined;
	results.push({ name, detail, cold, warm: elapsedMs / iterations, gc });
}

async function sample(): Promise<Sample> {
	const focus = loadFocusSource();

	// 1. Tokenizer + node tree. keepTokens:false is what the index builds use; the previews
	//    keep tokens, so time the heavier of the two.
	await bench('parseHoi4File', `${(focus.text.length / 1024).toFixed(0)} KiB`, 5, () => {
		parseHoi4File(focus.text, '');
	});

	// 2. Condition extraction over every trigger in that file, accumulating into one shared
	//    exprs array -- the arrangement the preview schemas actually use.
	const parsed = parseHoi4File(focus.text, '');
	const triggerNodes = collectTriggerNodes(parsed);
	await bench('extractConditionValue', `${triggerNodes.length} trigger blocks`, 5, () => {
		const exprs: unknown[] = [];
		for (const node of triggerNodes) {
			extractConditionValue(node.value, countryScope, exprs);
		}
	});

	// 3. The render path: one big style table plus the escaping every content builder runs
	//    over mod-supplied text.
	await bench('StyleTable.toRawCss', '10000 rules, called twice', 5, () => {
		const table = new StyleTable();
		for (let i = 0; i < 10000; i++) {
			table.oneTimeStyle('bench-item', () => `\n    left: ${i}px;\n    top: ${i * 2}px;\n`);
		}
		// Every content builder calls it once for the <style> block and once for update.styleCss.
		table.toRawCss();
		table.toRawCss();
	});

	const escapeInput = Array.from(
		{ length: 2000 },
		(_, i) => `Focus <b>"bench_${i}"</b> & its 'tooltip' text\nwith a second line`,
	);
	await bench('htmlEscape', `${escapeInput.length} strings`, 20, () => {
		for (const value of escapeInput) {
			htmlEscape(value);
		}
	});

	// 4. The province bitmap pass: per-pixel flood fill plus border path assembly.
	const grid = generateProvinceGrid(512, 512, 12);
	await bench('fillEdges', `512x512, ${grid.provinces.length} provinces`, 3, () => {
		const provinces = grid.provinces.map((p) => ({ color: p.color, warnings: [] }));
		return fillEdges(provinces, grid.colorByPosition, grid.width, grid.height);
	}, { gc: true });

	const provinceBmp = loadProvinceBmp();
	await bench('getProvincesByPosition', provinceBmp.label, 5, () => {
		return getProvincesByPosition(provinceBmp.image);
	}, { gc: true });

	const fullGrid = await getProvincesByPosition(provinceBmp.image);
	await bench('fillEdges (full map)', provinceBmp.label, 3, () => {
		return fillEdges(fullGrid.provinces, fullGrid.colorByPosition, provinceBmp.image.width, provinceBmp.image.height);
	}, { gc: true });

	// A chain of states where only the border between consecutive states is passable.
	for (const count of [10, 200]) {
		const states = Array.from({ length: count }, (_, id) => ({
			id, provinces: Array.from({ length: 12 }, (_, i) => id * 12 + i),
		}));
		const provinces = states.flatMap(state => state.provinces.map(id => ({
			edges: [{ to: id - 1, type: '' }, { to: id + 1, type: '' }],
		})));
		await bench('Supply area contiguity', `${count} states, ${provinces.length} provinces`, 15, () => {
			if (checkStatesContiguous(states, provinces)) {
				throw new Error('Expected a connected supply area');
			}
		});
	}

	// 5. Texture decoding, the cost behind every icon a preview shows. DXT5 is what the game's
	//    icons are saved as; A8R8G8B8 is the uncompressed format beside it.
	for (const [label, fourCC] of [['DXT5', 'DXT5'], ['A8R8G8B8', undefined]]) {
		const dds = generateDds(1024, fourCC);
		await bench(`DDS decode ${label}`, '1024x1024', 5, () => {
			DDS.parse(dds.buffer, dds.byteOffset).images[0].getFullRgba();
		});
	}

	// 6. The other half of a decoded picture: writing it back out as a PNG, as imageWorker.ts does.
	//    Gradients with a little grain, because what deflate costs depends on what the pixels show.
	const picture = new PNG({ width: 1024, height: 1024 });
	for (let i = 0; i < picture.data.length; i += 4) {
		const x = (i / 4) % 1024;
		const y = Math.floor(i / 4096);
		picture.data.set([x >> 2, y >> 2, ((x + y) >> 3) + ((x * y) % 5), x < 64 ? 0 : 255], i);
	}
	await bench('PNG encode', '1024x1024', 5, () => {
		PNG.sync.write(picture);
	});

	return {
		results,
		peakRssKiB: process.resourceUsage().maxRSS,
		externalBytes: process.memoryUsage().external,
		fixtures: [
			describeFixture(`Focus: ${focus.label}`, focus.text, process.env.BENCH_FOCUS_FILE),
			describeFixture(`Map: ${provinceBmp.label}`, provinceBmp.bytes, process.env.BENCH_PROVINCES_BMP),
		],
	};
}

// Every `available`/`trigger`/`visible` block in the parsed tree -- the condition-shaped
// nodes a focus tree preview extracts.
interface BenchNode { name: string | null; value: BenchValue }
type BenchValue = BenchNode[] | { name: string } | string | number | null;

function collectTriggerNodes(node: BenchNode | BenchValue, into: BenchNode[] = []) {
	if (!node || typeof node !== 'object') {
		return into;
	}
	if (Array.isArray(node)) {
		for (const child of node) {
			collectTriggerNodes(child, into);
		}
		return into;
	}
	if (!('value' in node)) {
		return into;
	}
	const name = node.name;
	if (name === 'available' || name === 'trigger' || name === 'visible' || name === 'allowed') {
		into.push(node);
	}
	collectTriggerNodes(node.value, into);
	return into;
}

if (process.argv[2] === '--sample') {
	process.stdout.write(JSON.stringify(await sample()));
} else {
	// Run one at a time so the map passes do not compete for memory.
	const samples = Array.from({ length: 3 }, () => {
		const json = execFileSync(process.execPath, [import.meta.filename, '--sample'], { encoding: 'utf8' });
		return JSON.parse(json) as Sample;
	});
	console.log(report(samples));
}
