import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as yaml from "js-yaml";

const { isDocsOnlyDiff } = require("../../../../../scripts/compat-docs-classifier.ts");

interface WorkflowStep {
	id?: string;
	if?: string;
	uses?: string;
	"continue-on-error"?: boolean;
	run?: string;
	with?: { key?: string; path?: string; "fetch-depth"?: string | number };
}

const workflow = yaml.load(fs.readFileSync(path.join(__dirname, "../../../../../.github/workflows/compat.yml"), "utf8")) as {
	on: {
		push: { branches: string[]; paths: string[] };
		pull_request: unknown;
		workflow_dispatch: unknown;
		schedule: unknown;
	};
	jobs: {
		mods: { if?: string; steps: WorkflowStep[] };
		compat: { if?: string; name?: string; steps: WorkflowStep[] };
	};
};

const gate = "steps.classify.outputs.docs-only != 'true'";
const pushGuard = `github.event_name != 'push' && ${gate}`;

describe("compat checkout cache", () => {
	it("seeds on main when an input changes, without restricting PR or manual checks", () => {
		const inputs = ["compat/mods.json", "scripts/compat-checkout.ts"];
		assert.deepEqual(workflow.on.push.branches, ["main"]);
		assert.deepEqual(workflow.on.push.paths, [...inputs, ".github/workflows/compat.yml"]);
		assert.equal(workflow.on.pull_request, null);
		assert.equal(workflow.on.workflow_dispatch, null);
		const steps = workflow.jobs.compat.steps;
		const cache = steps.findIndex(step => step.with?.path === "compat-mods");
		assert.ok(cache >= 0);
		assert.ok(steps[cache].with?.key?.includes("matrix.id"));
		for (const input of inputs) { assert.ok(steps[cache].with?.key?.includes(`'${input}'`)); }
		assert.equal(steps[cache].if, gate);
		const checkout = steps.findIndex(step => step.run?.includes("scripts/compat-checkout.ts"));
		assert.ok(checkout > cache);
		assert.equal(steps[checkout].if, gate);
		for (const command of ["npm ci", "npm run compat"]) {
			assert.equal(steps.find(step => step.run?.includes(command))?.if, pushGuard);
		}
	});
});

const patchClasses: [string, string[], boolean][] = [
	["docs-only (pull request #589)", ["README.md", "docs/contributing-validation.md"], true],
	["mixed", ["docs/contributing-validation.md", "src/extension.ts"], false],
	["manifest", ["compat/mods.json"], false],
	["lockfile", ["package-lock.json"], false],
	["workflow", [".github/workflows/compat.yml"], false],
	["harness", ["src/test/compat/runcompat.ts"], false],
	["package", ["package.json"], false],
	["source", ["src/previewdef/event/payload.ts"], false],
];

describe("compat docs-only classifier", () => {
	for (const [name, names, expected] of patchClasses) {
		it(`classifies the ${name} patch as ${expected ? "docs-only" : "full"}`, () => {
			assert.equal(isDocsOnlyDiff(names), expected);
		});
	}

	it("judges both sides of a rename and a deletion like any other name", () => {
		assert.equal(isDocsOnlyDiff(["docs/old.md", "docs/new.md"]), true);
		assert.equal(isDocsOnlyDiff(["src/extension.ts", "docs/extension.md"]), false);
		assert.equal(isDocsOnlyDiff(["CHANGELOG.md"]), true);
		assert.equal(isDocsOnlyDiff(["src/extension.ts"]), false);
	});

	it("requires a nonempty diff and fails open on unknown names", () => {
		assert.equal(isDocsOnlyDiff([]), false);
		assert.equal(isDocsOnlyDiff(["docs/img/screenshot.png"]), false);
		assert.equal(isDocsOnlyDiff(["docs/nested/deep.md"]), false);
		assert.equal(isDocsOnlyDiff(["docs/tab\tname.md"]), false);
	});
});

describe("compat docs-only wiring", () => {
	it("classifies the pull request merge diff right after the node setup", () => {
		const steps = workflow.jobs.compat.steps;
		const classify = steps.find(step => step.id === "classify");
		assert.ok(classify);
		assert.equal(classify.if, "github.event_name == 'pull_request'");
		assert.equal(classify["continue-on-error"], true);
		assert.equal(classify.run, `node scripts/compat-docs-classifier.ts >> "$GITHUB_OUTPUT"`);
		// Two commits of history give HEAD^1 .. HEAD of the pull request merge commit.
		assert.equal(steps.find(step => step.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"], 2);
		const setup = steps.findIndex(step => step.uses?.startsWith("actions/setup-node@"));
		assert.ok(setup >= 0 && steps.indexOf(classify) > setup);
		assert.ok(steps.indexOf(classify) < steps.findIndex(step => step.run === "npm ci"));
	});

	it("keeps a successful step for docs-only pull requests", () => {
		const steps = workflow.jobs.compat.steps;
		const skip = steps.find(step => step.if === "steps.classify.outputs.docs-only == 'true'");
		assert.match(skip?.run ?? "", /echo /);
	});

	it("keeps the matrix check green and the release guard and schedule intact", () => {
		// The job itself is never conditional: the skipped steps leave `compat (<id>)` as a
		// successful check, which is what branch protection requires.
		assert.equal(workflow.jobs.compat.if, undefined);
		assert.equal(workflow.jobs.compat.name, "compat (${{ matrix.id }})");
		assert.ok(workflow.on.schedule, "the workflow keeps a scheduled full run");
		assert.equal(
			workflow.jobs.mods.if,
			"github.head_ref != 'release/version-bump' || github.event.pull_request.head.repo.full_name != github.repository",
		);
	});
});
