// After npm run pretest: node scripts/check-goals.ts <HOI4 install> <mod folder>
// Use a mod that leaves interface/goals.gfx to the game. It can still override individual icons.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const src = createRequire(new URL("../out-test/src/extension.js", import.meta.url));
src("./test/_vscode_stub");
const { mountRealDisk } = src("./test/compat/realdisk");
const { readFileFromModOrHOI4 } = src("./util/fileloader");
const { disposeImageDecodeWorkers } = src("./util/image/imagedecoder");
const { getIndexedGfxNames, getGfxContainerFile } = src("./util/gfxindex");
const { getGfxSpriteMap, getSpriteByGfxName } = src("./util/image/imagecache");
const { loadFocusIconCatalog } = src("./previewdef/focusiconcatalog/loader");

const [, , game, mod] = process.argv;
assert(game && mod, "Usage: node scripts/check-goals.ts <HOI4 install> <mod folder>");
const gameDir = resolve(game);
// Native DLC readers need a filesystem path, not the stub's literal hoi4installpath:/ string.
const { Uri } = src("./util/host").host();
const { Hoi4FsSchema } = src("./constants");
const parse = Uri.parse;
Uri.parse = (value: string) => value === `${Hoi4FsSchema}:/` ? Uri.file(gameDir) : parse(value);
const disk = await mountRealDisk({ gameDir, modDir: resolve(mod), settings: { gfxIndex: true, loadDlcContents: true } }, "package.json");
try {
	const file = "interface/goals.gfx";
	const [content, uri] = await readFileFromModOrHOI4(file);
	assert.equal(resolve(uri.fsPath), join(gameDir, file), `Expected the vanilla copy of ${file}`);
	console.log(`Resolved ${file} to ${uri.fsPath}`);
	assert(content.equals(readFileSync(join(gameDir, file))), "The mod did not resolve the vanilla goals file");
	const names = new Set(Array.from(String(content).matchAll(/^\s*name\s*=\s*"([^"]+)"/gmi), match => match[1]));
	assert(names.size, "No sprite names in goals.gfx");
	const map = await getGfxSpriteMap(file);
	const indexed = new Set(await getIndexedGfxNames());
	const missing = [...names].filter(name => !indexed.has(name) || !map[name]);
	console.log(`${names.size} distinct names, ${Object.keys(map).length} mapped, ${missing.length} missing from the map or index`);
	assert.equal(missing.length, 0, missing.slice(0, 5).join(", "));
	const { icons } = await loadFocusIconCatalog();
	const catalog = new Set(icons.map((icon: { name: string }) => icon.name));
	const winners = new Map<string, number>();
	let sample: string | undefined;
	for (const name of names) {
		const owner = await getGfxContainerFile(name);
		assert(owner, `No indexed file for ${name}`);
		assert(catalog.has(name), `Missing from the focus icon catalog: ${name}`);
		if (owner === file) {
			sample ??= name;
		} else {
			assert((await getGfxSpriteMap(owner))[name], `Index points to ${owner} but it does not define ${name}`);
		}
		winners.set(owner, (winners.get(owner) ?? 0) + 1);
	}
	console.log(winners);
	assert(sample, `No indexed icon resolves to ${file}`);
	assert(await getSpriteByGfxName(sample, []), `Could not load ${sample} through the index`);
	console.log(`Loaded ${sample} through the index`);
} finally {
	Uri.parse = parse;
	disposeImageDecodeWorkers();
	await disk.unmount();
}
