// Decides whether a pull request's diff is docs-only, so .github/workflows/compat.yml can skip
// its costly steps. The workflow feeds this `git diff --no-renames --name-only -z HEAD^1 HEAD --`
// over the pull request merge commit, so a rename arrives as an added and a deleted name and
// both sides are judged like any other name. Only README.md, CHANGELOG.md and docs/*.md count
// as documentation: a nonempty diff whose every name is one of those skips the run, and an empty
// diff, a name outside the list, or any failure runs the full check.

import { execFileSync } from "node:child_process";

// docs/*.md is one level of markdown with a plain filename. A nested, non-markdown, or oddly
// named name under docs/ is not documentation here, so it keeps the full check.
function isDocsOnlyName(changedName: string): boolean {
	return (
		changedName === "README.md" ||
		changedName === "CHANGELOG.md" ||
		/^docs\/[A-Za-z0-9._-]+\.md$/.test(changedName)
	);
}

// The classifier: skip only for a nonempty diff whose every changed name is documentation.
function isDocsOnlyDiff(changedNames: string[]): boolean {
	return changedNames.length > 0 && changedNames.every(isDocsOnlyName);
}

// The command line the workflow runs. Emits one `docs-only=<true|false>` line for $GITHUB_OUTPUT
// and always exits 0: a classifier failure must answer "full", not fail the check.
function decide(): boolean {
	try {
		const raw = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD", "--"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		return isDocsOnlyDiff(raw.split("\0").filter((changedName) => changedName !== ""));
	} catch {
		return false;
	}
}

// Run the CLI only as the entry point; the tests require the classifier and must not emit a
// decision line into mocha's output.
if (import.meta.main) {
	process.stdout.write(`docs-only=${decide()}\n`);
}

export { isDocsOnlyDiff };
