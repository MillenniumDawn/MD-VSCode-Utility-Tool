import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as yaml from "js-yaml";

const workflow = yaml.load(fs.readFileSync(path.join(__dirname, "../../../../../.github/workflows/compat.yml"), "utf8")) as {
	on: { push: { branches: string[]; paths: string[] }; pull_request: unknown; workflow_dispatch: unknown };
	jobs: { compat: { steps: { if?: string; run?: string; with?: { key?: string; path?: string } }[] } };
};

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
		const checkout = steps.findIndex(step => step.run?.includes("scripts/compat-checkout.ts"));
		assert.ok(checkout > cache);
		assert.equal(steps[checkout].if, undefined);
		for (const command of ["npm ci", "npm run compat"]) {
			assert.equal(steps.find(step => step.run?.includes(command))?.if, "github.event_name != 'push'");
		}
	});
});
