// Print the working copy's version, or the highest package.json version at the given Git refs.
import fs from 'node:fs';
import { higherVersion, readVersion } from './bump-version.ts';
import { git } from './lib/git.ts';

export function versionAt(ref: string) {
	return readVersion(git(['show', '--end-of-options', `${ref}:package.json`]));
}

if (process.argv[1] === import.meta.filename) {
	const refs = process.argv.slice(2);
	const version = refs.length ? refs.map(versionAt).reduce(higherVersion) : readVersion(fs.readFileSync('package.json', 'utf8'));
	process.stdout.write(`${version}\n`);
}
