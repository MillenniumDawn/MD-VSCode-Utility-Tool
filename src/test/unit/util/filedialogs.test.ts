import * as assert from "assert";
import type * as vscode from "vscode";
import { Commands } from "../../../constants";
import { registerHoiFs } from "../../../util/hoifs";
import { whenModDependenciesSettled } from "../../../util/moddependencies";
import { registerModFile } from "../../../util/modfile";
import { resetParentModsForTest } from "../../../util/parentmods";
import { handOver } from "../host";

class Disposable {
	static from(...items: { dispose(): unknown }[]): Disposable {
		return new Disposable(() => items.forEach((item) => item.dispose()));
	}
	constructor(readonly dispose: () => void) {}
}

describe("file dialogs", () => {
	const commands = new Map<string, () => unknown>();
	let asked: vscode.OpenDialogOptions[];

	beforeEach(() => {
		commands.clear();
		asked = [];
		const nothing = () => new Disposable(() => undefined);
		handOver({
			Disposable: Disposable as any,
			EventEmitter: class { event = nothing; } as any,
			StatusBarAlignment: { Left: 1 },
			Uri: { parse: (value: string) => ({ toString: () => value }) as vscode.Uri },
			commands: {
				registerCommand: ((id: string, run: () => unknown) => {
					commands.set(id, run);
					return nothing();
				}) as any,
			},
			window: {
				createStatusBarItem: () => ({ show: () => undefined, dispose: () => undefined }) as any,
				// The entry that leads to the file dialog is the last one.
				showQuickPick: (async (items: vscode.QuickPickItem[]) => items.at(-1)) as any,
				showOpenDialog: async (options?: vscode.OpenDialogOptions) => {
					asked.push(options!);
					return undefined;
				},
			},
			workspace: {
				isTrusted: true,
				workspaceFolders: [],
				getConfiguration: () => ({ installPath: "", modFile: "", parentModPaths: [], inspect: () => undefined }) as any,
				onDidChangeConfiguration: nothing as any,
				onDidChangeWorkspaceFolders: nothing as any,
				onDidSaveTextDocument: nothing as any,
				registerFileSystemProvider: nothing as any,
			},
		});
	});

	// A Mac shows the button and no title.
	for (const [what, register, command, text] of [
		["the game folder", registerHoiFs, Commands.SelectHoiFolder, "Select the Hearts of Iron IV folder"],
		["a mod file", registerModFile, Commands.SelectModFile, "Select working mod"],
	] as const) {
		it(`says that it wants ${what}, in the title and on the button`, async () => {
			const registration = register();
			try {
				await commands.get(command)!();
				await whenModDependenciesSettled();
			} finally {
				registration.dispose();
				resetParentModsForTest();
			}

			assert.strictEqual(asked.length, 1);
			assert.strictEqual(asked[0]!.title, text);
			assert.strictEqual(asked[0]!.openLabel, text);
		});
	}
});
