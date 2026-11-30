import { execFileSync } from 'node:child_process';

export function git(args: string[]) {
	return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

export function tagExists(tag: string) {
	try {
		// --quiet keeps a missing tag from writing "Needed a single revision" to stderr; a miss is an
		// expected answer here, not a failure.
		git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]);
		return true;
	} catch {
		return false;
	}
}
