// Narrows the bullets scripts/pr-bullets.ts collected down to the ones that still need writing.
//
//   node scripts/select-bullets.ts --bullets-file bullets.json --output fresh.json \
//       --skip 114 --covered 109,110
//
// .github/workflows/release.yml drops three kinds of bullet before touching CHANGELOG.md:
//
//   --skip     the pull request that carried a hand-written version bump. It already wrote its own
//              changelog section on main, so seeding a second bullet from its title would repeat it.
//   --covered  every pull request the open release pull request has already written a bullet for,
//              read from its body. This is what stops a bullet reworded by hand from being seeded again
//              on the next merge.
//
// A pull request that changed CHANGELOG.md itself is dropped as well: it wrote its own bullet on
// main, and the release pull request takes main's section as it stands. So is one labelled
// `no-changelog`, which asked for no bullet at all.
//
// bullets[i], pullRequests[i] and entries[i] describe the same pull request, so all three are
// filtered together. Bullets past the end of pullRequests came from a commit with no pull request
// behind it, are covered by nothing, and are kept.

import fs from 'node:fs';
import { parseFlags } from './lib/flags.ts';
import type { Collected } from './pr-bullets.ts';

interface Options { file?: string; output?: string; skip?: string; covered?: string }

function select(found: Partial<Collected>, options: Options) {
	const skip = String(options.skip ?? '').trim();
	const covered = new Set(String(options.covered ?? '').split(',').map((value) => value.trim()).filter(Boolean));

	const bullets = Array.isArray(found?.bullets) ? found.bullets : [];
	const pullRequests = Array.isArray(found?.pullRequests) ? found.pullRequests : [];
	const entries = Array.isArray(found?.entries) ? found.entries : [];

	const keep = pullRequests
		.map((_, index) => index)
		.filter((index) => {
			const number = String(pullRequests[index]);
			return number !== skip && !covered.has(number) && !entries[index]?.wroteChangelog
				&& !entries[index]?.noChangelog;
		});

	return {
		bullets: keep.map((index) => bullets[index]).concat(bullets.slice(pullRequests.length)),
		pullRequests: keep.map((index) => pullRequests[index]),
		entries: keep.map((index) => entries[index]).filter(Boolean),
	};
}

function parseArgs(argv: string[]) {
	return parseFlags<Options>(argv, {
		'--bullets-file': 'file',
		'--output': 'output',
		'--skip': 'skip',
		'--covered': 'covered',
	}, { defaults: { file: '', output: '', skip: '', covered: '' } });
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	if (!options.file) {
		throw new Error('Pass --bullets-file <file>');
	}
	const found: Collected = JSON.parse(fs.readFileSync(options.file, 'utf8'));
	const result = select(found, options);
	const json = `${JSON.stringify(result, undefined, '\t')}\n`;

	fs.writeFileSync(options.output || options.file, json);
	process.stdout.write(`kept=${result.pullRequests.length}\n`);
}

if (process.argv[1] === import.meta.filename) {
	main();
}

export { parseArgs, select };
