// Collects the changelog bullets for a release: one per pull request merged since the last tag.
//
//   node scripts/pr-bullets.ts --tag v1.1.23 --output bullets.json
//
// .github/workflows/release.yml runs this to seed the release pull request. Every commit on
// main since the tag is asked which pull request it came from, so a squash merge ("Title (#108)")
// and a merge commit ("Merge pull request #97 from ...") both resolve to the real pull request --
// parsing the subject line would only handle one of the two. A commit that belongs to no pull
// request gets no bullet -- it is named in the log instead -- and a pull request Dependabot opened
// gets none either.
//
// The output is JSON: { bullets, pullRequests, entries }, where bullets[i] belongs to
// pullRequests[i] and entries[i] carries what the rest of the release needs to know about it --
// its title, the "[ Component ]" prefix its files earned and the subsection its labels put it in.

import fs from 'node:fs';
import { bulletFor, issueFromBody } from './bump-version.ts';
import { componentForFiles, hasLabel, sectionForPullRequest, type PullRequest } from './changelog-bullets.ts';
import { warn, notice } from './lib/actions-log.ts';
import { parseFlags } from './lib/flags.ts';
import { gh } from './lib/github.ts';
import { git } from './lib/git.ts';

interface Options { tag?: string; repo?: string; output?: string }
export type Collected = ReturnType<typeof bulletsFromPullRequests>;
export type Entry = Collected['entries'][number];

function lines(output: string) {
	return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

// The pure half: a list of pull requests in merge order becomes the changelog bullets. A pull
// request listed twice (two commits, one pull request) contributes one bullet.
//
// The prefix comes from the files the pull request touched and the subsection from its labels, so
// both are decided here rather than being left to whoever merges the release pull request.
function bulletsFromPullRequests(pullRequests: PullRequest[]) {
	const seen = new Set();
	const bullets = [];
	const numbers = [];
	const entries = [];

	for (const pr of pullRequests ?? []) {
		const number = Number(pr?.number);
		if (!Number.isInteger(number) || seen.has(number) || isDependencyBump(pr)) {
			continue;
		}
		seen.add(number);
		numbers.push(number);

		const issue = issueFromBody(pr.body);
		const component = componentForFiles(pr.files);
		const section = sectionForPullRequest(pr);
		const noChangelog = hasLabel(pr.labels, 'no-changelog');
		bullets.push(noChangelog ? '' : withComponent(bulletFor(pr.title, issue), component));
		entries.push({
			number,
			title: String(pr.title ?? '').trim(),
			body: pr.body ?? '',
			component,
			section,
			issue,
			...(noChangelog ? { noChangelog: true } : {}),
			wroteChangelog: wroteChangelog(pr),
		});
	}

	return { bullets, pullRequests: numbers, entries };
}

// A pull request Dependabot opened. A dependency bump says nothing to a user of the extension, and
// .github/dependabot.yml opens one a week, so it is left out of the changelog rather than left for
// whoever merges the release pull request to delete every time.
function isDependencyBump(pullRequest: PullRequest) {
	return String(pullRequest?.user?.login ?? '').toLowerCase() === 'dependabot[bot]';
}

// A pull request that changed CHANGELOG.md wrote its own bullet, so none is seeded from its title.
// Asking the files rather than matching sentences or issue numbers is what keeps a seeded bullet
// from standing next to the one the branch wrote (Issue #498).
function wroteChangelog(pullRequest: PullRequest) {
	return (pullRequest?.files ?? []).some((file) => String(file ?? '').replace(/^\.\//, '') === 'CHANGELOG.md');
}

// "- Title." becomes "- [ Focus Tree ] Title." A bullet that already carries a prefix keeps it.
function withComponent(bullet: string, component?: string) {
	const text = String(bullet ?? '');
	if (!component || /^-\s*\[/.test(text)) {
		return text;
	}
	return text.replace(/^-\s*/, `- [ ${component} ] `);
}

function api<T>(path: string, args: string[] = []): T | undefined {
	try {
		const output = gh(['api', path, '-H', 'Accept: application/vnd.github+json', ...args]);
		return JSON.parse(output);
	} catch (error) {
		// An unauthenticated gh, a rate limit or a commit pushed straight to main all land here; every
		// caller has something sensible to do with nothing. It is said in the log all the same: an
		// expired token used to route every merge into "no pull request" and seed the release from
		// raw commit subjects with nothing to show why.
		const detail = String((error instanceof Error && 'stderr' in error ? error.stderr : undefined) ?? (error instanceof Error ? error.message : '')).split(/\r?\n/).find(Boolean) ?? '';
		warn(`gh api ${path} failed${detail ? `: ${detail}` : ''}`);
		return undefined;
	}
}

function pullRequestsForCommit(repo: string, sha: string): PullRequest[] {
	const parsed = api<PullRequest[]>(`repos/${repo}/commits/${sha}/pulls`);
	return Array.isArray(parsed) ? parsed : [];
}

// The paths a pull request touched, for the "[ Component ]" prefix. Capped at one page: a pull
// request with more than a hundred files has no single component anyway, and the majority rule in
// componentForFiles reads a sample the same way it reads the whole. No --paginate, which would
// print one JSON array per page back to back and leave nothing JSON.parse accepts.
function filesForPullRequest(repo: string, number: number) {
	const parsed = api<{ filename: string }[]>(`repos/${repo}/pulls/${number}/files`, ['-X', 'GET', '-f', 'per_page=100']);
	return Array.isArray(parsed) ? parsed.map((file) => file?.filename).filter(Boolean) : [];
}

// The labels on the issue this pull request closes, so a fix filed under an issue labelled `bug`
// lands in Bugfixes even when the pull request itself was never labelled.
function issueLabels(repo: string, issue?: number) {
	if (!issue) {
		return [];
	}
	const parsed = api<Pick<PullRequest, 'labels'>>(`repos/${repo}/issues/${issue}`);
	return Array.isArray(parsed?.labels) ? parsed.labels : [];
}

// Everything bulletsFromPullRequests needs that the commits endpoint does not already return.
function enrich(repo: string | undefined, pullRequest: PullRequest) {
	if (!repo || !pullRequest) {
		return pullRequest;
	}
	return {
		...pullRequest,
		files: filesForPullRequest(repo, pullRequest.number),
		issueLabels: issueLabels(repo, issueFromBody(pullRequest.body)),
	};
}

function collect(options: Options) {
	const range = `${options.tag}..HEAD`;
	// --first-parent: the merges themselves, not every commit that came along inside them.
	const commits = lines(git(['log', range, '--first-parent', '--pretty=%H']));

	const found = [];
	const withoutPullRequest = [];
	for (const sha of commits) {
		const prs = options.repo ? pullRequestsForCommit(options.repo, sha) : [];
		if (prs.length === 0) {
			withoutPullRequest.push(sha);
			continue;
		}
		for (const pr of prs) {
			found.push({ number: pr.number, title: pr.title, body: pr.body, labels: pr.labels, user: pr.user });
		}
	}

	// Newest first in git log, but a changelog reads better in the order things landed.
	found.reverse();
	// Enrichment costs two more requests per pull request, so drop the repeats first --
	// --first-parent lists the same pull request twice when two of its commits landed separately,
	// and bulletsFromPullRequests would only discard the second one afterwards.
	const seen = new Set();
	const once = found.filter((pr) => {
		if (seen.has(pr.number) || isDependencyBump(pr)) {
			return false;
		}
		seen.add(pr.number);
		return true;
	});
	const result = bulletsFromPullRequests(once.map((pr) => enrich(options.repo, pr)));

	// A commit with no pull request behind it -- pushed straight to main -- used to seed a bullet
	// from its subject, which is how "- workflow." and "- Update task.yml." reached the changelog:
	// a web-editor default is not a sentence for a user. There is nothing to write one from, so
	// none is written; the commits are named in the log for whoever merges the release pull request
	// to add one by hand if the change deserves it.
	const bare = withoutPullRequest
		.reverse()
		.map((sha) => ({ sha, subject: git(['log', '-1', '--pretty=%s', sha]) }))
		.filter(({ subject }) => !/^Merge (pull request|branch|remote-tracking)/i.test(subject));
	if (bare.length > 0) {
		notice(`${bare.length} commit(s) on main came from no pull request and seed no changelog bullet: `
			+ bare.map(({ sha, subject }) => `${sha.slice(0, 7)} "${subject}"`).join(', '));
	}

	return result;
}

function parseArgs(argv: string[]) {
	return parseFlags<Options>(argv, {
		'--tag': 'tag',
		'--repo': 'repo',
		'--output': 'output',
	}, { defaults: { repo: process.env.GITHUB_REPOSITORY ?? '', output: '' } });
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	if (!options.tag) {
		throw new Error('Pass --tag <tag> to say where the release range starts');
	}

	const result = collect(options);
	const json = JSON.stringify(result, undefined, '\t');
	if (options.output) {
		fs.writeFileSync(options.output, `${json}\n`);
	}
	process.stdout.write(`${json}\n`);
}

if (process.argv[1] === import.meta.filename) {
	main();
}

export {
	bulletsFromPullRequests,
	collect,
	filesForPullRequest,
	isDependencyBump,
	issueLabels,
	parseArgs,
	pullRequestsForCommit,
	withComponent,
	wroteChangelog,
};
