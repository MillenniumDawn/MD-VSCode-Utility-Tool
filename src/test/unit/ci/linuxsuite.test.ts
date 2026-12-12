import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as yaml from "js-yaml";

interface Step {
	run?: string;
	if?: string;
	uses?: string;
	"continue-on-error"?: boolean;
	with?: Record<string, unknown>;
}

interface Workflow {
	jobs: Record<string, { steps?: Step[] }>;
}

const repoRoot = path.join(__dirname, "..", "..", "..", "..", "..");
const workflow = yaml.load(
	fs.readFileSync(path.join(repoRoot, ".github", "workflows", "test.yml"), "utf8"),
) as Workflow;
const scripts = (JSON.parse(
	fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
) as { scripts: Record<string, string> }).scripts;
const compileScript = fs.readFileSync(path.join(repoRoot, "scripts", "compile-tests.ts"), "utf8");

describe("the Windows-only unit job keeps Ubuntu coverage", () => {
	it("runs the coverage command over the same suite the removed Ubuntu runner executed", () => {
		// The standalone Ubuntu member went out of the unit matrix; the only Linux execution of the
		// suite left in .github/workflows/test.yml is the coverage step of the test job, so it has to
		// be the same `npm test` under c8, not a narrower command.
		assert.strictEqual(scripts["test:coverage"], "c8 npm test --ignore-scripts");
		assert.strictEqual(scripts["pretest:coverage"], scripts.pretest);
		assert.strictEqual(scripts.pretest, "node scripts/compile-tests.ts");
	});

	it("coverage compiles the same two test projects as the plain suite", () => {
		assert.match(
			compileScript,
			/\["tsconfig\.test\.json", "tsconfig\.webview\.test\.json"\]/,
		);
	});

	it("keeps the pure, legacy and webview collections in the covered command", () => {
		const test = scripts.test;
		assert.ok(test.includes("out-test/src/test/unit/setup.js"), "no unit setup require");
		assert.ok(
			test.includes("out-test/src/test/unit/**/*.test.js"),
			"the pure collection is missing from the coverage run",
		);
		assert.ok(
			test.includes("./out-test/src/test/_vscode_stub.js"),
			"the legacy stub collection is missing from the coverage run",
		);
		assert.ok(
			test.includes("out-test-webview/src/test/webview/**/*.test.js"),
			"the jsdom webview collection is missing from the coverage run",
		);
	});

	it("keeps the gates and packaging steps running on Ubuntu", () => {
		const runs = (workflow.jobs.test?.steps ?? []).map(step => step.run ?? "");
		for (const command of [
			"npm run lint",
			"node scripts/native-tsc.ts --noEmit -p tsconfig.json",
			"npm run check:scripts",
			"npm run knip",
			"npm run dupes",
			"npm run test:coverage",
			"npm run package",
			"npm run smoke:webviews",
			"npm run test:integration",
			"npm run test:web",
		]) {
			assert.ok(runs.some(run => run.includes(command)), `${command} is not in the test job`);
		}
		const gate = (workflow.jobs.test?.steps ?? []).find(step =>
			step.run?.includes("scripts/diff-coverage.ts"));
		assert.ok(gate, "the changed-lines coverage gate is not in the test job");
		assert.strictEqual(gate.if, "github.event_name == 'pull_request'");
	});
});

describe("the coverage report uploads when the changed-lines gate fails", () => {
	const steps = workflow.jobs.test?.steps ?? [];
	const gate = steps.find(step => step.run?.includes("scripts/diff-coverage.ts"));
	const upload = steps.find(
		step => step.uses?.startsWith("actions/upload-artifact@")
			&& step.with?.path === "coverage/lcov.info",
	);

	it("guards the upload with not-cancelled, leaving the gate's failure in place", () => {
		// The upload had no condition, so a failed gate skipped it -- dropping the lcov report
		// exactly when it was needed. The gate still fails the job; only the upload runs anyway.
		assert.ok(gate, "the changed-lines coverage gate is not in the test job");
		assert.ok(upload, "the coverage upload step is not in the test job");
		assert.strictEqual(gate.if, "github.event_name == 'pull_request'");
		assert.strictEqual(gate["continue-on-error"], undefined, "the gate must still fail the job");
		assert.strictEqual(upload.if, "${{ !cancelled() }}");
	});

	it("keeps the artifact settings, so no report still means no artifact", () => {
		assert.strictEqual(upload?.with?.name, "coverage-lcov");
		assert.strictEqual(upload?.with?.path, "coverage/lcov.info");
		assert.strictEqual(upload?.with?.["if-no-files-found"], "ignore");
	});
});
