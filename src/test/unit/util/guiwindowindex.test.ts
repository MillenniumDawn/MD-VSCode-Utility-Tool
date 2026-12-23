import * as assert from "assert";
import { mock } from "node:test";
import * as path from "path";
import type * as vscode from "vscode";
import { clearDlcZipCache } from "../../../util/fileloader";
import { _clearGuiWindowIndexForTest, findContainerWindows } from "../../../util/guiwindowindex";
import { Logger } from "../../../util/logger";
import { handOver } from "../host";

function uri(fsPath: string): vscode.Uri {
	return { scheme: "file", path: fsPath, fsPath, fragment: "", toString: () => `file://${fsPath}` } as vscode.Uri;
}

describe("util/guiwindowindex findContainerWindows", () => {
	const files: Record<string, string> = {
		"/mod/interface/unclosed.gui":
			"@WIDTH = 120\nguiTypes = { containerWindowType = { name = trust_window size = { width = @WIDTH height = 40 } }",
		"/mod/interface/broken.gui": "guiTypes = { containerWindowType = { name = broken_window } } }",
	};
	let errors: string[];

	beforeEach(async () => {
		errors = [];
		mock.method(Logger, "error", (message: string) => errors.push(message));
		handOver({
			Uri: {
				parse: (value: string) => uri(value.replace(/^file:\/\//, "")),
				joinPath: (base: vscode.Uri, ...parts: string[]) => uri(path.posix.join(base.fsPath, ...parts)),
			},
			FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
			workspace: {
				workspaceFolders: [{ uri: uri("/mod") }],
				textDocuments: [],
				getConfiguration: () => ({}),
				fs: {
					stat: async (target: vscode.Uri) => {
						if (!(target.fsPath in files)) {
							throw new Error(`ENOENT ${target.fsPath}`);
						}
						return { type: 1, mtime: 1, ctime: 1, size: 1 };
					},
					readFile: async (target: vscode.Uri) => Buffer.from(files[target.fsPath]!),
				},
			},
		});
		_clearGuiWindowIndexForTest();
		await clearDlcZipCache();
	});

	afterEach(async () => {
		mock.restoreAll();
		_clearGuiWindowIndexForTest();
		await clearDlcZipCache();
	});

	it("finds and reads a window in a file that leaves out its last closing brace, as the game does", async () => {
		const { trust_window: found } = await findContainerWindows(["trust_window"], ["interface/unclosed.gui"]);
		assert.strictEqual(found?.file, "interface/unclosed.gui");
		assert.strictEqual(found.window.size?.width?._value, 120);
		assert.deepStrictEqual(errors, []);
	});

	it("still reports a file that is broken any other way", async () => {
		assert.deepStrictEqual(await findContainerWindows(["broken_window"], ["interface/broken.gui"]), {});
		assert.strictEqual(errors.length, 1);
		assert.match(errors[0]!, /Cannot parse interface\/broken\.gui/);
	});
});
