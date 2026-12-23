import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runTests } from "@vscode/test-electron";
import { otherFiles, previewFiles } from "./activationFiles";
import { integrationLaunchArgs } from "./launchArgs";

// Pinned so the build under test only changes with a commit. The cache step in
// .github/workflows/test.yml hashes this file, so moving the pin is what fetches a new build.
const version = "1.138.0";
const launchArgs = integrationLaunchArgs(process.platform);
const workspaceFiles = [
	...otherFiles.map(file => `notes/${file}`),
	...[...previewFiles, ...otherFiles].map(file => `mod/${file}`),
];

function removeWorkspace(root: string, workspaceFile: string): void {
	fs.unlinkSync(workspaceFile);
	const folders = new Set<string>();
	for (const file of workspaceFiles) {
		fs.unlinkSync(path.join(root, file));
		for (let folder = path.dirname(file); folder !== "."; folder = path.dirname(folder)) {
			folders.add(folder);
		}
	}
	// A folder's path is longer than its parent's, so each one is empty by its turn.
	for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
		fs.rmdirSync(path.join(root, folder));
	}
	fs.rmdirSync(root);
}

async function main(): Promise<void> {
	const extensionDevelopmentPath = path.resolve(__dirname, "../../../../");
	const extensionTestsPath = path.resolve(__dirname, "./suite/index");
	try {
		if (process.argv[2] === "--bench-startup") {
			const { benchmarkStartup } = await import("./startup/runner");
			return await benchmarkStartup(version, extensionDevelopmentPath, process.argv[3], process.argv[4], process.argv[5]);
		}
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "md-utilities-integration-"));
		for (const file of workspaceFiles) {
			fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
			fs.writeFileSync(path.join(root, file), "");
		}
		// Every launch opens an editor window, so all the tests share one. Adding a folder to a
		// .code-workspace keeps the extension host running, where a plain folder would restart it.
		const workspaceFile = path.join(root, "test.code-workspace");
		fs.writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: "notes" }] }));
		try {
			await runTests({
				version,
				extensionDevelopmentPath,
				extensionTestsPath,
				launchArgs: [workspaceFile, ...launchArgs],
			});
		} finally {
			removeWorkspace(root, workspaceFile);
		}
	} catch (err) {
		console.error("Failed to run integration tests", err);
		process.exit(1);
	}
}

// A stalled VS Code download is retried but leaves its `tar` behind, which would keep this process open.
void main().then(() => process.exit());
