// The version and tag a pre-release build goes out as.
//
//   node scripts/prerelease-version.ts            # report only
//   node scripts/prerelease-version.ts --apply    # and write it into package.json
//
// GITHUB_RUN_NUMBER and GITHUB_RUN_ATTEMPT say which build this is; --run-number and --run-attempt
// override them. The answer is written to $GITHUB_OUTPUT as `version` and `tag`, and
// .github/workflows/release.yml packages and publishes from there.
//
// VS Code's channel convention: stable takes the even minors and the pre-release channel takes the
// odd minor directly above, so a pre-release is always ahead of the stable release it was built
// from. The Actions run number is the patch, which only ever climbs, so a pre-release version is
// never reused and never collides with a stable patch.
//
// The version stays plain digits because VS Code rejects a SemVer prerelease suffix in an extension
// version. Only the Git tag carries one -- v1.3.57-pre.2 for extension version 1.3.57 -- which is
// what keeps a rerun of the same build from trying to write a tag that already exists.
//
// Nothing here is committed. The workflow writes package.json in its own checkout and throws it
// away; CHANGELOG.md is never touched, because a pre-release is not a release.

import fs from 'node:fs';
import path from 'node:path';
import { parseVersion, readVersion, stableMinor, writeVersion } from './bump-version.ts';
import { warn, notice } from './lib/actions-log.ts';
import { parseFlags } from './lib/flags.ts';

interface Options { version?: string; cwd?: string; runNumber?: string; runAttempt?: string; apply?: boolean }

function positiveInteger(value: unknown, what: string) {
	const text = String(value ?? '').trim();
	if (!/^\d+$/.test(text) || Number(text) < 1) {
		throw new Error(`The ${what} must be a positive whole number, not: ${value}`);
	}
	return Number(text);
}

// The version and tag for one pre-release build, and a warning when the stable line it was derived
// from is not where it should be.
function prereleaseIdentity(options: Options = {}) {
	const [major, minor] = parseVersion(options.version);
	const run = positiveInteger(options.runNumber, 'run number');
	const attempt = positiveInteger(options.runAttempt ?? 1, 'run attempt');

	const version = `${major}.${stableMinor(minor) + 1}.${run}`;
	// Stable is meant to sit on an even minor. This repository does not yet, so the odd minor is
	// rounded up to the even line it belongs to rather than failing the build -- 1.1.x and 1.2.x both
	// produce 1.3.x pre-releases, so moving stable onto 1.2.0 later changes nothing here.
	const warning = minor % 2 === 0
		? undefined
		: `Stable is on ${major}.${minor}, an odd minor, which is where pre-releases belong. `
			+ `Pre-releases are derived from the ${major}.${stableMinor(minor)} line above it instead.`;

	return { version, tag: `v${version}-pre.${attempt}`, warning };
}

function evaluate(options: Options = {}) {
	const root = options.cwd ?? process.cwd();
	const packageJsonPath = path.join(root, 'package.json');
	const packageJsonText = fs.readFileSync(packageJsonPath, 'utf8');
	const stable = readVersion(packageJsonText);

	const identity = prereleaseIdentity({ ...options, version: stable });

	if (options.apply) {
		fs.writeFileSync(packageJsonPath, writeVersion(packageJsonText, identity.version));
	}

	return { ...identity, stable, applied: options.apply === true };
}

function report(result: ReturnType<typeof evaluate>) {
	if (result.warning) {
		warn(result.warning);
	}
	const message = `Pre-release ${result.version} from stable ${result.stable}, tagged ${result.tag}.`;
	notice(message);

	const outputPath = process.env.GITHUB_OUTPUT;
	if (outputPath) {
		fs.appendFileSync(outputPath, `version=${result.version}\ntag=${result.tag}\n`);
	}

	const summaryPath = process.env.GITHUB_STEP_SUMMARY;
	if (summaryPath) {
		fs.appendFileSync(summaryPath, `### Pre-release\n\n${message}\n`);
	}
}

function parseArgs(argv: string[]) {
	return parseFlags<Options>(argv, {
		'--apply': { name: 'apply', value: true },
		'--run-number': 'runNumber',
		'--run-attempt': 'runAttempt',
	}, {
		defaults: {
			apply: false,
			runNumber: process.env.GITHUB_RUN_NUMBER ?? '',
			runAttempt: process.env.GITHUB_RUN_ATTEMPT || '1',
		},
	});
}

function main() {
	report(evaluate(parseArgs(process.argv.slice(2))));
}

if (process.argv[1] === import.meta.filename) {
	main();
}

export { evaluate, parseArgs, prereleaseIdentity };
