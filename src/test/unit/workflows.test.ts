import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as yaml from "js-yaml";

interface Step {
	uses?: string;
	run?: string;
	with?: Record<string, unknown>;
	env?: Record<string, string>;
	if?: string;
}

interface Workflow {
	name?: string;
	jobs: Record<string, { steps?: Step[]; if?: string }>;
}

const workflowDir = path.join(__dirname, "..", "..", "..", "..", ".github", "workflows");

function workflow(file: string): Workflow {
	return yaml.load(fs.readFileSync(path.join(workflowDir, file), "utf8")) as Workflow;
}

function steps(file: string): Step[] {
	return Object.values(workflow(file).jobs).flatMap(job => job.steps ?? []);
}

// One comment as GitHub's API returns it, flattened out of the pages `gh api --paginate --slurp`
// hands the selector on stdin.
interface Comment {
	id: number;
	user?: { login: string | null } | null;
	body?: string | null;
}

// Runs the comment step's SELECT_COMMENT expression exactly as production does (`node -p`, pages
// on stdin) and returns the comment id it picked: empty means the advisory is created, not updated.
function selectedCommentId(pages: Comment[][]): string {
	const comment = steps("version-check.yml").find(step => step.run?.includes("<!-- version-check -->"));
	assert.ok(comment);
	const expression = comment.env?.SELECT_COMMENT;
	assert.ok(expression, "the comment step names its selection expression");
	return execFileSync(process.execPath, ["-p", expression], {
		input: JSON.stringify(pages),
		encoding: "utf8",
	}).trim();
}

describe("workflow checkout and comment safety", () => {
	it("never persists checkout credentials in any workflow", () => {
		for (const file of fs.readdirSync(workflowDir).filter(file => /\.ya?ml$/.test(file))) {
			for (const step of steps(file)) {
				if (step.uses?.startsWith("actions/checkout@")) {
					assert.strictEqual(step.with?.["persist-credentials"], false, file);
				}
			}
		}
	});

	it("passes the pull request base ref as data, not shell source", () => {
		const check = steps("version-check.yml").find(step => step.run?.includes("scripts/check-version.ts"));
		assert.ok(check);
		assert.strictEqual(check.env?.BASE_REF, "${{ github.base_ref }}");
		assert.match(check.run ?? "", /--base-ref "origin\/\$BASE_REF"/);
		assert.doesNotMatch(check.run ?? "", /\$\{\{/);
	});

	it("searches every page for an existing version-check comment", () => {
		const comment = steps("version-check.yml").find(step => step.run?.includes("<!-- version-check -->"));
		assert.ok(comment);
		assert.match(comment.run ?? "", /comments="repos\/\$GITHUB_REPOSITORY\/issues\/\$PR\/comments"/);
		assert.match(comment.run ?? "", /gh api "\$comments" --paginate\b/);
	});

	it("skips the comment step on a fork pull request", () => {
		const comment = steps("version-check.yml").find(step => step.run?.includes("<!-- version-check -->"));
		assert.ok(comment);
		assert.match(comment.if ?? "", /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
	});

	it("keeps the version check name stable for branch protection", () => {
		const version = workflow("version-check.yml");
		assert.strictEqual(version.name, "Version");
		assert.deepStrictEqual(Object.keys(version.jobs), ["version"]);
	});
});

describe("release pull request checks", () => {
	const skip = "github.head_ref != 'release/version-bump' || github.event.pull_request.head.repo.full_name != github.repository";

	it("skips the test and compat suites on the bot's release branch only", () => {
		const jobs = (file: string) => workflow(file).jobs;
		assert.strictEqual(jobs("test.yml").test.if, skip);
		assert.strictEqual(jobs("test.yml").unit.if, skip);
		assert.strictEqual(jobs("compat.yml").compat.if, skip);
		assert.strictEqual(jobs("version-check.yml").version.if, undefined);
	});

	it("smoke tests the packaged webview bundles before the release build is handed on", () => {
		const build = workflow("release.yml").jobs["build-release"].steps ?? [];
		const packaged = build.findIndex(step => step.run === "npm run package");
		const smoke = build.findIndex(step => step.run === "npm run smoke:webviews");
		const upload = build.findIndex(step => step.uses?.startsWith("actions/upload-artifact@"));
		assert.ok(packaged !== -1 && packaged < smoke && smoke < upload, `${packaged}, ${smoke}, ${upload}`);
	});
});

describe("version-check comment selection", () => {
	const marker = "<!-- version-check -->";
	const bot = "github-actions[bot]";

	it("leaves a user comment quoting the marker alone and creates a new advisory", () => {
		const id = selectedCommentId([
			[{ id: 101, user: { login: "AngriestBird" }, body: `Quoting the advisory.\n${marker}` }],
		]);

		assert.strictEqual(id, "");
	});

	it("updates the genuine workflow bot advisory in place", () => {
		const id = selectedCommentId([
			[{ id: 101, user: { login: "AngriestBird" }, body: `Quoting the advisory.\n${marker}` }],
			[{ id: 102, user: { login: bot }, body: `${marker}\n\n### Note` }],
		]);

		assert.strictEqual(id, "102");
	});

	it("creates a new advisory when no prior comment qualifies", () => {
		assert.strictEqual(selectedCommentId([]), "");
		// Both conditions are required: the marker from another author and a bot comment without
		// the marker are not the workflow's advisory.
		assert.strictEqual(
			selectedCommentId([
				[{ id: 105, user: null, body: marker }, { id: 106, user: { login: bot }, body: null }],
				[{ id: 103, user: { login: bot }, body: "An unrelated bot comment." }],
				[{ id: 104, user: { login: "dependabot[bot]" }, body: marker }],
			]),
			"",
		);
	});
});
