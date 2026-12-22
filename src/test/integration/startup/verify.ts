import * as assert from "node:assert/strict";

interface Run {
	indexes: string[];
	config: Record<string, unknown>;
	images: { jobs: number };
}

// The editor settings a run adds to the benchmark's own, as the JSON text of an object.
export function parseSettings(text: string | undefined): Record<string, unknown> {
	if (text === undefined) {
		return {};
	}
	let settings: unknown;
	try {
		settings = JSON.parse(text);
	} catch (error) {
		throw new Error(`The settings are not JSON: ${text}`, { cause: error });
	}
	if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
		throw new Error(`The settings must be a JSON object: ${text}`);
	}
	return settings as Record<string, unknown>;
}

// `result` is the launch's result file, which the suite writes its error into before it fails.
export function launchFailure(phase: string, result: string | undefined, logs: string[]): string {
	const reason = result === undefined ? undefined : (JSON.parse(result) as { error?: unknown }).error;
	return typeof reason === "string"
		? `The ${phase} launch failed: ${reason}`
		: `The ${phase} editor failed without a reason from the benchmark suite. See ${logs.join(" and ")}.`;
}

// A second process is not evidence of a cache hit. The index timer counts files sent to the parser.
export function verifyPair(cold: Run, cached: Run): void {
	assert.deepEqual(cached.config, cold.config, "Preview settings changed between launches");
	assert.equal(cached.images.jobs, cold.images.jobs, "Different image workloads");
	for (const index of ["sharedFocusIndex", "gfxIndex"]) {
		const counts = (run: Run) => {
			const lines = run.indexes.filter(line => line.startsWith(`[Timer] ${index}.workspace:`));
			assert.equal(lines.length, 1, `Expected one ${index} workspace build`);
			const match = /\| (\d+) files, (\d+) parsed$/.exec(lines[0]);
			assert.ok(match, `Unrecognized index timing: ${lines[0]}`);
			return { files: Number(match[1]), parsed: Number(match[2]) };
		};
		const { files, parsed } = counts(cold);
		assert.ok(files > 0 && parsed === files, `Expected a cold ${index} build`);
		assert.deepEqual(counts(cached), { files, parsed: 0 }, `Expected all ${index} files from cache`);
	}
}
