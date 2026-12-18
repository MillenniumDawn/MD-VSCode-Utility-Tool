import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { waitFor } from "../../waitfor";
import type { activate } from "./probe";

// The runner only sees exit code 1, so the result file carries the reason to it.
export async function run(): Promise<void> {
	try {
		await measure();
	} catch (error) {
		const reason = error instanceof Error ? error.stack ?? error.message : String(error);
		fs.writeFileSync(process.env.MD_BENCH_RESULT!, JSON.stringify({ phase: process.env.MD_BENCH_PHASE, error: reason }, null, 2));
		throw error;
	}
}

async function measure(): Promise<void> {
	const extension = vscode.extensions.getExtension<ReturnType<typeof activate>>("MilleniumDawnModTeam.hearts-of-iron-iv-utilities-2026");
	assert.ok(extension);
	await waitFor(() => extension.isActive, { timeout: 30000, message: "No automatic activation" });
	const inputs = JSON.parse(process.env.MD_BENCH_INPUTS!);
	const phase = process.env.MD_BENCH_PHASE;
	const settings = vscode.workspace.getConfiguration("mdHoi4Utilities");
	const config = Object.fromEntries([
		"sharedFocusIndex", "gfxIndex", "localisationIndex", "ideaSwapIndex",
		"imageDecodeWorkers", "previewLocalisation", "focusTreeLayout", "installPath",
	].map(key => [key, settings.get(key)]));
	const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, inputs.fixture);
	let timer: NodeJS.Timeout | undefined;
	try {
		const result = await Promise.race([
			extension.exports(file),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("Timed out waiting for the focus tree and icons")), 120000);
			}),
		]);
		const data = { ...inputs, phase, version: extension.packageJSON.version, editor: vscode.version, node: process.version, config, ...result };
		fs.writeFileSync(process.env.MD_BENCH_RESULT!, JSON.stringify(data, null, 2));
	} finally {
		clearTimeout(timer);
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
	}
}
