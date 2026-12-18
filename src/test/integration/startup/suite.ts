import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { waitFor } from "../../waitfor";
import { writeFailureResult } from "./launch";
import type { activate } from "./probe";

export async function run(): Promise<void> {
	const resultPath = process.env.MD_BENCH_RESULT!;
	const phase = process.env.MD_BENCH_PHASE;
	let inputs: unknown;
	let timer: NodeJS.Timeout | undefined;
	try {
		inputs = JSON.parse(process.env.MD_BENCH_INPUTS!);
		const extension = vscode.extensions.getExtension<ReturnType<typeof activate>>("MilleniumDawnModTeam.hearts-of-iron-iv-utilities-2026");
		assert.ok(extension, "The startup probe extension was not found");
		await waitFor(() => extension.isActive, { timeout: 30000, message: "No automatic activation" });
		const settings = vscode.workspace.getConfiguration("mdHoi4Utilities");
		const config = Object.fromEntries([
			"sharedFocusIndex", "gfxIndex", "localisationIndex", "ideaSwapIndex",
			"imageDecodeWorkers", "previewLocalisation", "focusTreeLayout", "installPath",
		].map(key => [key, settings.get(key)]));
		const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, (inputs as { fixture: string }).fixture);
		const result = await Promise.race([
			extension.exports(file),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("Timed out waiting for the focus tree and icons")), 120000);
			}),
		]);
		const data = { ...(inputs as object), phase, version: extension.packageJSON.version, editor: vscode.version, node: process.version, config, ...result };
		fs.writeFileSync(resultPath, JSON.stringify(data, null, 2));
	} catch (error) {
		try {
			writeFailureResult(resultPath, phase, error, inputs);
		} catch (writeError) {
			console.error("Could not write the startup failure result", writeError);
		}
		console.error(`Startup benchmark ${phase ?? "launch"} failed:`, error);
		throw error;
	} finally {
		clearTimeout(timer);
		try {
			await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		} catch {
			// The launch already failed or the window is going away; do not mask the first error.
		}
	}
}
