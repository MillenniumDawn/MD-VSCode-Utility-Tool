import * as assert from "node:assert";
import * as path from "node:path";
import * as vscode from "vscode";
import { waitFor } from "../../waitfor";
import { previewFiles } from "../activationFiles";

const extensionId = "MilleniumDawnModTeam.hearts-of-iron-iv-utilities-2026";

function getExtension(): vscode.Extension<unknown> {
	const extension = vscode.extensions.getExtension(extensionId);
	assert.ok(extension, "extension not found");
	return extension;
}

// An extension activates once per window, so these run in order: the window opens on a folder of
// notes, then gains a mod folder.
suite("workspaceContains activation", () => {
	const mod = vscode.Uri.file(path.join(path.dirname(vscode.workspace.workspaceFile!.fsPath), "mod"));

	test("stays inactive in a folder without preview files", () => {
		// VS Code starts the tests only once it has checked the folders the window opened with.
		assert.strictEqual(getExtension().isActive, false, "the extension activated without a matching file");
	});

	test("activates on its own when a mod folder is added", async () => {
		const extension = getExtension();
		assert.ok(vscode.workspace.updateWorkspaceFolders(1, 0, { uri: mod }), "the mod folder was not added");
		await waitFor(() => extension.isActive, {
			timeout: 15000,
			message: "the extension did not activate on its own",
		});
	});

	// findFiles runs the same search as the activation check, so one window covers every pattern.
	test("has an activation pattern for every preview file and no other file", async () => {
		const found = new Set<string>();
		for (const event of getExtension().packageJSON.activationEvents as string[]) {
			if (!event.startsWith("workspaceContains:")) {
				continue;
			}
			const pattern = new vscode.RelativePattern(mod, event.slice("workspaceContains:".length));
			for (const uri of await vscode.workspace.findFiles(pattern)) {
				found.add(path.relative(mod.fsPath, uri.fsPath).split(path.sep).join("/"));
			}
		}
		assert.deepStrictEqual([...found].sort(), [...previewFiles].sort());
	});
});
