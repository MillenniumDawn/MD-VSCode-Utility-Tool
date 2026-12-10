// Writes the names-only manifest of the base game that the hardcoded-path test checks against.
//
// The extension names game files in its source: `interface/goals.gfx`, `common/national_focus`,
// `GFX_focus_link_up_down`. When one of those only exists in Millennium Dawn, the preview works
// for MD and goes quiet on the base game and on every other mod, and no test notices, because
// every fixture was written by hand. The manifest is what the base game actually ships: the
// relative path of every file and folder under the folders a preview reads, and the name of every
// sprite in `interface/**/*.gfx`. Names only, never content, so it can be committed.
//
// Run:   node scripts/vanilla-manifest.ts "<HOI4 install>" [--out compat/vanilla-manifest.json.gz]
// Rerun after a game patch; compat/README.md says what to do with the diff.

import fs, { type Dirent } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const repoRoot = path.resolve(import.meta.dirname, '..');
const defaultOut = path.join(repoRoot, 'compat', 'vanilla-manifest.json.gz');

// The folders a preview or one of its indexes reads from the game.
const manifestRoots = ['common', 'events', 'interface', 'gfx', 'map', 'history', 'localisation'];

// Vanilla declares these sprite families directly in `spriteTypes` blocks.
const spriteTypeNames = new Set([
	'spritetype',
	'corneredtilespritetype',
	'frameanimatedspritetype',
	'textspritetype',
	'progressbartype',
	'circularprogressbartype',
	'maskedshieldtype',
	'piecharttype',
	'linecharttype',
	'arrowtype',
]);
const spriteNamePattern = /^GFX_[A-Za-z0-9_.-]+$/;

type GfxToken = { value: string; quoted: boolean };

function tokenizeGfx(content: string): GfxToken[] {
	const tokens: GfxToken[] = [];
	for (let i = 0; i < content.length;) {
		const char = content[i];
		if (/\s/.test(char)) {
			i++;
		} else if (char === '#') {
			while (i < content.length && content[i] !== '\n' && content[i] !== '\r') {
				i++;
			}
		} else if (char === '"') {
			let end = i + 1;
			while (end < content.length) {
				if (content[end] === '\\') {
					end += 2;
				} else if (content[end++] === '"') {
					break;
				}
			}
			tokens.push({ value: content.slice(i + 1, Math.max(i + 1, end - 1)), quoted: true });
			i = end;
		} else if ('{}='.includes(char)) {
			tokens.push({ value: char, quoted: false });
			i++;
		} else {
			const start = i;
			while (i < content.length && !/\s/.test(content[i]) && !'{}=#"'.includes(content[i])) {
				i++;
			}
			tokens.push({ value: content.slice(start, i), quoted: false });
		}
	}
	return tokens;
}

function spriteNames(content: string): Set<string> {
	const tokens = tokenizeGfx(content);
	const sprites = new Set<string>();
	const blocks: ('other' | 'spriteTypes' | 'sprite')[] = [];
	for (let i = 0; i < tokens.length;) {
		const token = tokens[i];
		if (!token.quoted && token.value === '}') {
			blocks.pop();
			i++;
		} else if (!token.quoted && i + 2 < tokens.length
			&& !tokens[i + 1].quoted && tokens[i + 1].value === '='
			&& !tokens[i + 2].quoted && tokens[i + 2].value === '{') {
			const parent = blocks[blocks.length - 1];
			const key = token.value.toLowerCase();
			const block = blocks.length === 0 && key === 'spritetypes'
				? 'spriteTypes'
				: parent === 'spriteTypes' && spriteTypeNames.has(key) ? 'sprite' : 'other';
			blocks.push(block);
			i += 3;
		} else if (!token.quoted && token.value === '{') {
			blocks.push('other');
			i++;
		} else if (!token.quoted && i + 2 < tokens.length
			&& !tokens[i + 1].quoted && tokens[i + 1].value === '=') {
			if (blocks[blocks.length - 1] === 'sprite' && token.value.toLowerCase() === 'name'
				&& spriteNamePattern.test(tokens[i + 2].value)) {
				sprites.add(tokens[i + 2].value);
			}
			i += 3;
		} else {
			i++;
		}
	}
	return sprites;
}

function walk(root: string, relative: string, entries: Dirent[], files: string[], dirs: string[]) {
	for (const entry of entries) {
		const child = relative + '/' + entry.name;
		if (entry.isDirectory()) {
			dirs.push(child);
			// No try/catch here: a folder that cannot be read once it has been listed -- a
			// permission error, or one that vanished in between -- must fail the manifest
			// rather than drop its whole subtree and leave an incomplete listing.
			const childEntries = fs.readdirSync(path.join(root, child), { withFileTypes: true });
			walk(root, child, childEntries, files, dirs);
		} else if (entry.isFile()) {
			files.push(child);
		}
	}
}

function readVersion(installDir: string) {
	try {
		const settings = JSON.parse(fs.readFileSync(path.join(installDir, 'launcher-settings.json'), 'utf8'));
		return String(settings.rawVersion ?? settings.version ?? 'unknown');
	} catch {
		return 'unknown';
	}
}

function spritesOf(installDir: string, files: string[]) {
	const sprites = new Set<string>();
	for (const file of files) {
		if (!file.startsWith('interface/') || !file.toLowerCase().endsWith('.gfx')) {
			continue;
		}
		const content = fs.readFileSync(path.join(installDir, file), 'latin1');
		for (const name of spriteNames(content)) {
			sprites.add(name);
		}
	}
	return [...sprites].sort();
}

function buildManifest(installDir: string) {
	const files: string[] = [];
	const dirs: string[] = [];
	for (const root of manifestRoots) {
		// The initial read of an optional root is the only one that may come up empty: a root
		// the install does not ship is skipped. Every other failure -- an unreadable root above
		// all, where an existence check would read a permission error as "missing" -- propagates
		// with the path fs names in the error.
		let entries: Dirent[];
		try {
			entries = fs.readdirSync(path.join(installDir, root), { withFileTypes: true });
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
				continue;
			}
			throw error;
		}
		dirs.push(root);
		walk(installDir, root, entries, files, dirs);
	}
	if (files.length === 0) {
		throw new Error(`No game files found under ${installDir}; pass the HOI4 install folder.`);
	}
	files.sort();
	dirs.sort();
	return { version: readVersion(installDir), files, dirs, sprites: spritesOf(installDir, files) };
}

function writeManifest(manifest: ReturnType<typeof buildManifest>, outFile: string) {
	fs.mkdirSync(path.dirname(outFile), { recursive: true });
	fs.writeFileSync(outFile, zlib.gzipSync(JSON.stringify(manifest), { level: 9 }));
}

function main(argv: string[]) {
	const outIndex = argv.indexOf('--out');
	const outFile = outIndex >= 0 ? path.resolve(argv[outIndex + 1]) : defaultOut;
	const installDir = argv.find((arg, i) => !arg.startsWith('--') && argv[i - 1] !== '--out');
	if (!installDir) {
		console.error('Usage: node scripts/vanilla-manifest.ts <HOI4 install> [--out <file>]');
		return 1;
	}
	const manifest = buildManifest(path.resolve(installDir));
	writeManifest(manifest, outFile);
	console.log(`Game ${manifest.version}: ${manifest.files.length} files, ${manifest.dirs.length} folders, `
		+ `${manifest.sprites.length} sprites -> ${path.relative(repoRoot, outFile)}`);
	return 0;
}

if (process.argv[1] === import.meta.filename) {
	process.exitCode = main(process.argv.slice(2));
}

export { buildManifest, writeManifest, manifestRoots };
