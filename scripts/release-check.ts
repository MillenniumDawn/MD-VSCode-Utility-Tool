// Decides what a push to main should do: publish, open a release pull request, or nothing.
//
//   node scripts/release-check.ts            # from a push to main
//   node scripts/release-check.ts --manual   # from a workflow_dispatch
//   node scripts/release-check.ts --daily    # from the pre-release schedule
//
// GITHUB_REPOSITORY and GITHUB_SHA say which commit to look at; --repo and --sha override them.
//
// .github/workflows/release.yml runs this once, in its `check` job, and every other job in it --
// the release pull request, the pre-release build, the release -- reads the answer from that job's
// outputs, so none of them can disagree about what a push is. The answer is written to
// $GITHUB_OUTPUT as `tag`, `lastTag`, `version`, `release`, `bump`, `adopt` and `adoptedFrom`, and
// the exit code is always 0 -- "nothing to release" is an answer, not a failure.
//
// Publishing is tied to the release pull request, not to the version number. A branch that bumps
// package.json on its own no longer ships the moment it is merged; the bump is carried into the
// open release pull request instead, so a run of merges becomes one release.
//
// Where an untagged version came from is asked of the commit that delivered it -- the last one on
// main's first-parent line that changed "version" in package.json -- not of the push being
// checked. The two differ when a merge lands after the bump: a release whose publish failed on
// both registries keeps no tag, and the next feature merge used to read that as a hand bump of
// its own, adopt it under the wrong pull request number, and open a second release pull request
// for a version that was about to be tagged out from under it.
//
// The outcomes:
//   release=true            an untagged version arrived from release/version-bump on this very
//                           push, so publish it. Also the merge of a fix/release-v<version>
//                           branch -- the one release.yml opens when publishing failed --
//                           whatever the tag says: the version goes out again, and a target that
//                           already has it is left alone by the publish jobs.
//   adopt=true bump=true    an untagged version arrived from somewhere else -- a branch bumped by
//                           hand. The release pull request takes that version over instead of
//                           bumping past it, and publishing waits for that pull request.
//   bump=true               the tag is taken and the extension itself changed, so a release pull
//                           request has to carry the next version
//   release=false bump=false  only documentation and CI changed since the tag; nothing to ship.
//                           Also an untagged version that an earlier push merged from
//                           release/version-bump: its publish failed, the fix pull request is
//                           what publishes it.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readVersion } from './bump-version.ts';
import { isExempt } from './check-version.ts';
import { pullRequestsForCommit } from './pr-bullets.ts';
import { notice } from './lib/actions-log.ts';
import { parseFlags } from './lib/flags.ts';
import { git, tagExists } from './lib/git.ts';

interface Options { sha?: string; repo?: string; manual?: boolean; daily?: boolean; cwd?: string }
interface State {
	tag: string; tagExists: boolean; manual: boolean; changedFiles: string[];
	fromFixBranch: boolean; fromReleaseBranch: boolean; mergedReleaseBranch: boolean; bumpedEarlier: boolean;
}

const releaseBranch = 'release/version-bump';
// The branch release.yml pushes when a release failed to publish. Its merge is a release too.
const fixBranch = /^fix\/release-v\d+\.\d+\.\d+$/;

function isFixBranch(ref?: string) {
	return fixBranch.test(String(ref ?? ''));
}

function gitSucceeds(args: string[]) {
	try {
		execFileSync('git', args, { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

function releaseBranchReachable(sha: string) {
	const tip = `refs/remotes/origin/${releaseBranch}`;
	return gitSucceeds(['rev-parse', '--verify', '--quiet', tip])
		&& gitSucceeds(['merge-base', '--is-ancestor', tip, sha]);
}

// Only the merge that brought the release branch in has it reachable from the commit but not from
// the commit's first parent. Reachability alone is not enough -- the branch stays reachable for
// every later push to main as well.
function mergedReleaseBranch(sha: string) {
	return releaseBranchReachable(sha) && !gitSucceeds(['merge-base', '--is-ancestor', `refs/remotes/origin/${releaseBranch}`, `${sha}^`]);
}

// An adopted release branch starts at the commit that bumped the version by hand. Its empty
// release commit is therefore the first commit after that bump that can identify the release on
// later pushes, even though `mergedReleaseBranch` quite correctly rejects those later pushes.
function releaseBranchMergedAfter(sha: string, bumpSha: string) {
	const tip = `refs/remotes/origin/${releaseBranch}`;
	return releaseBranchReachable(sha)
		&& gitSucceeds(['merge-base', '--is-ancestor', bumpSha, tip]);
}

// The fix branch is deleted the moment its pull request merges, so unlike the release branch there
// is no remote ref left to test reachability against. The merge commit still names it.
function mergedFixBranch(sha: string) {
	let subject;
	try {
		subject = git(['log', '-1', '--pretty=%s', sha]);
	} catch {
		return false;
	}
	return /^Merge pull request #\d+ from [^/\s]+\/fix\/release-v\d+\.\d+\.\d+$/.test(subject);
}

// The commit that delivered the version package.json carries now: the newest one on the
// first-parent line of `sha` whose diff touched a "version" line holding exactly that value. On
// main that is the merge of the pull request that bumped, whether it was the release pull request
// or a branch bumping by hand. Empty when nothing matches -- a shallow clone, or a version that
// was never written -- and the caller falls back to the push itself.
function versionBumpCommit(sha: string, version: string) {
	const literal = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	try {
		return git(['log', '--first-parent', '-1', '--format=%H', `-G"version"\\s*:\\s*"${literal}"`, sha, '--', 'package.json']);
	} catch {
		return '';
	}
}

// Which pull request delivered the version, and whether that was the release pull request; and
// whether this push merged the fix pull request for a failed release.
//
// Two commits, because they answer two questions. `bumpSha` is the commit that changed "version"
// -- see versionBumpCommit -- and says where the version came from, which is the same answer on
// the push that merged it and on every push after it. `sha` is the push itself, which is the only
// commit that can be the merge of the fix branch. When the two are the same commit, one lookup
// answers both.
//
// The pull request behind a commit is the reliable answer, because it survives a squash merge as
// well as a merge commit -- the same lookup scripts/pr-bullets.ts uses to name the pull requests in
// the changelog. When it finds nothing (an unauthenticated gh, a rate limit) the shape of the
// history answers on its own.
function pushSource(repo: string | undefined, sha: string, bumpSha = sha) {
	const lookup = (commit: string) => (repo ? pullRequestsForCommit(repo, commit) : []);
	const bumpPullRequests = lookup(bumpSha);
	const pushPullRequests = bumpSha === sha ? bumpPullRequests : lookup(sha);
	const fromReleaseBranch = bumpPullRequests.some((pr) => pr?.head?.ref === releaseBranch);
	const mergedRelease = pushPullRequests.some((pr) => pr?.head?.ref === releaseBranch)
		|| (pushPullRequests.length === 0 && mergedReleaseBranch(sha));
	const fromFixBranch = pushPullRequests.some((pr) => isFixBranch(pr?.head?.ref));

	return {
		number: bumpPullRequests[0]?.number ?? '',
		fromReleaseBranch:
			fromReleaseBranch
			|| (bumpPullRequests.length === 0 && mergedReleaseBranch(bumpSha))
			|| releaseBranchMergedAfter(sha, bumpSha),
		mergedReleaseBranch: mergedRelease,
		fromFixBranch: fromFixBranch || (pushPullRequests.length === 0 && mergedFixBranch(sha)),
		bumpedEarlier: bumpSha !== sha,
	};
}

function resolveCommit(ref: string) {
	try {
		return git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
	} catch {
		return ref;
	}
}

// The last version that actually shipped. It is the tag itself in the ordinary case, but when a
// branch bumped package.json by hand the tag for that version does not exist yet, and the changelog
// bullets still have to be collected from the release before it.
// Pre-release tags are excluded on purpose. They look like release tags -- v1.3.57-pre.1 matches
// v[0-9]* -- but taking one as the last release would omit everything before the daily build.
function lastReleaseTag() {
	try {
		return git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', '--exclude', '*-pre.*']);
	} catch {
		return '';
	}
}

function changedSince(tag: string) {
	const output = git(['diff', '--name-only', `${tag}..HEAD`]);
	return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

// The whole decision, with the git lookups already done, so it can be tested without a repository.
function decide(state: State) {
	const tag = state.tag;
	const version = tag.replace(/^v/, '');

	// The fix for a failed publish is a release in itself, tag or no tag. Whoever fixed it either
	// left the version alone -- the same build goes out again, and a registry that already has it
	// says so and is skipped -- or bumped it, and then the new version has no tag yet anyway.
	if (state.fromFixBranch) {
		return {
			tag,
			version,
			release: true,
			bump: false,
			adopt: false,
			notice:
				`This push merged the fix pull request for a failed release, so ${tag} is published` +
				(state.tagExists ? ' again; a target that already has it is left alone.' : '.'),
		};
	}

	if (!state.tagExists) {
		// A manual run is someone asking for this version to go out now, whatever opened it.
		// The push that merged the release branch publishes even when that branch only appended
		// bullets to a version a hand bump had already written.
		if (state.manual || state.mergedReleaseBranch || (state.fromReleaseBranch && !state.bumpedEarlier)) {
			return {
				tag,
				version,
				release: true,
				bump: false,
				adopt: false,
				notice: `Tag ${tag} does not exist yet and this push came from the release pull request, so it is published.`,
			};
		}

		// The release pull request was merged by an earlier push and its version never got a tag,
		// which means neither registry took the build. The fix pull request that failure opened
		// is what publishes it. Publishing again from here would ship this push's code under a
		// version whose changelog does not mention it, and adopting it would open a second release
		// pull request for a version the fix is about to tag -- one that could then never publish.
		if (state.fromReleaseBranch) {
			return {
				tag,
				version,
				release: false,
				bump: false,
				adopt: false,
				notice:
					`Tag ${tag} does not exist yet: ${version} was merged from ${releaseBranch} by an earlier push and ` +
					'did not publish. Only its fix pull request retries the release.',
			};
		}

		return {
			tag,
			version,
			release: false,
			bump: true,
			adopt: true,
			notice:
				`Tag ${tag} does not exist yet, but this push did not come from ${releaseBranch}, so a branch ` +
				`bumped the version itself. The release pull request takes ${version} over and publishes it.`,
		};
	}

	const shipped = (state.changedFiles ?? []).filter((file) => !isExempt(file));
	// A manual run is asking for a release, so it never takes the documentation exemption.
	if (!state.manual && shipped.length === 0) {
		return {
			tag,
			version,
			release: false,
			bump: false,
			adopt: false,
			notice:
				`Tag ${tag} already exists, and nothing outside documentation and CI changed since it, ` +
				'so there is nothing to release.',
		};
	}

	return {
		tag,
		version,
		release: false,
		bump: true,
		adopt: false,
		notice:
			`Tag ${tag} already exists while ${shipped.length} file(s) that ship in the extension changed ` +
			'since it, so a release pull request is needed.',
	};
}

function evaluate(options: Options = {}) {
	const root = options.cwd ?? process.cwd();
	const version = readVersion(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
	const tag = `v${version}`;
	const exists = tagExists(tag);

	// Resolved to a hash so it compares with the commit versionBumpCommit names; GITHUB_SHA is one
	// already, HEAD is not.
	const sha = resolveCommit(options.sha ?? 'HEAD');
	// Asked in every case: a tagged version still has to know whether this push merged the fix
	// branch for it. Only an untagged one has to know which commit brought the version in.
	const source = pushSource(options.repo, sha, exists ? sha : versionBumpCommit(sha, version) || sha);

	const result = decide({
		tag,
		tagExists: exists,
		manual: options.manual === true,
		fromReleaseBranch: source.fromReleaseBranch,
		mergedReleaseBranch: source.mergedReleaseBranch,
		fromFixBranch: source.fromFixBranch,
		bumpedEarlier: source.bumpedEarlier,
		changedFiles: exists ? changedSince(tag) : [],
	});

	if (options.daily) {
		const preRelease = !result.release && git(['tag', '--points-at', sha, '--list', 'v[0-9]*']) === '';
		return {
			tag, version, release: false, bump: false, adopt: false, lastTag: '', adoptedFrom: '', preRelease,
			notice: preRelease ? `Build the daily pre-release for ${sha}.` : `Skip ${sha}: a release merge or an already tagged build.`,
		};
	}

	return {
		...result,
		preRelease: false,
		lastTag: exists ? tag : lastReleaseTag(),
		// The pull request that wrote the bump being adopted. Its changelog bullets are already on
		// main, so the release pull request must not seed a second one for it.
		adoptedFrom: result.adopt ? source.number : '',
	};
}

function report(result: ReturnType<typeof evaluate>) {
	notice(result.notice);

	const outputPath = process.env.GITHUB_OUTPUT;
	if (outputPath) {
		fs.appendFileSync(
			outputPath,
			`tag=${result.tag}\nlastTag=${result.lastTag ?? result.tag}\nversion=${result.version}\n` +
			`release=${result.release}\npreRelease=${result.preRelease}\nbump=${result.bump}\nadopt=${result.adopt}\n` +
			`adoptedFrom=${result.adoptedFrom ?? ''}\n`);
	}

	const summaryPath = process.env.GITHUB_STEP_SUMMARY;
	if (summaryPath) {
		fs.appendFileSync(summaryPath, `### Release check\n\n${result.notice}\n`);
	}
}

function parseArgs(argv: string[]) {
	return parseFlags<Options>(argv, {
		'--manual': { name: 'manual', value: true },
		'--daily': { name: 'daily', value: true },
		'--repo': 'repo',
		'--sha': 'sha',
	}, {
		defaults: {
			manual: false,
			repo: process.env.GITHUB_REPOSITORY ?? '',
			sha: process.env.GITHUB_SHA || 'HEAD',
		},
	});
}

function main() {
	report(evaluate(parseArgs(process.argv.slice(2))));
}

if (process.argv[1] === import.meta.filename) {
	main();
}

export { decide, evaluate, isFixBranch, lastReleaseTag, parseArgs, pushSource, releaseBranch, versionBumpCommit };
