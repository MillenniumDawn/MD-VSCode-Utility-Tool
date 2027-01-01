import trimStart from "lodash/trimStart";
import type * as vscode from "vscode";
import { host } from "./host";
import { Commands, ConfigurationKey, Hoi4FsSchema } from "../constants";
import { forceError } from "./common";
import { error } from "./debug";
import { clearDlcZipCache } from "./fileloader";
import { localize } from "./i18n";
import {
	checkInstallPath,
	clearInstallPathCache,
	getInstallPathUri,
	setInstallPathUri,
} from "./installpath";
import { refreshModDependencies } from "./moddependencies";
import { checkParentModPaths, clearParentModCache } from "./parentmods";
import { getConfiguration, isFileScheme } from "./vsccommon";

export function registerHoiFs(): vscode.Disposable {
	const disposables: vscode.Disposable[] = [];
	disposables.push(
		host().commands.registerCommand(Commands.SelectHoiFolder, selectHoiFolder),
	);
	try {
		disposables.push(
			host().workspace.registerFileSystemProvider(
				Hoi4FsSchema,
				new Hoi4UtilsFsProvider(),
				{ isReadonly: true },
			),
		);
	} catch (e) {
		if (
			!forceError(e).message.includes(
				`scheme '${Hoi4FsSchema}' is already registered`,
			)
		) {
			throw e;
		}
	}

	if (!IS_WEB_EXT) {
		disposables.push(
			host().workspace.onDidChangeConfiguration(onChangeWorkspaceConfiguration),
		);
		void checkInstallPath();
	}

	disposables.push(
		host().workspace.onDidChangeConfiguration(onChangeParentModPaths),
	);
	disposables.push(
		host().workspace.onDidSaveTextDocument(onSaveTextDocument),
	);
	disposables.push(
		host().workspace.onDidChangeWorkspaceFolders(onChangeWorkspaceFolders),
	);
	void checkParentModPaths();
	void refreshModDependencies();

	return host().Disposable.from(...disposables);
}

async function selectHoiFolder(): Promise<void> {
	const title = localize("installpath.select", "Select the Hearts of Iron IV folder");
	const dialogOptions: vscode.OpenDialogOptions = {
		title,
		// macOS shows no title on a file dialog, only the button.
		openLabel: title,
		canSelectFolders: true,
		canSelectFiles: false,
		canSelectMany: false,
	};
	// TODO proposed API
	// dialogOptions.allowUIResources = true;
	const result = await host().window.showOpenDialog(dialogOptions);
	if (!result) {
		return;
	}

	const uri = result[0];
	if (uri === undefined) {
		return;
	}
	if (!IS_WEB_EXT && isFileScheme(uri)) {
		const conf = getConfiguration();
		try {
			await conf.update(
				"installPath",
				uri.fsPath,
				host().ConfigurationTarget.Global,
			);
		} catch (e) {
			error(e);
			void host().window.showErrorMessage(
				localize(
					"installpath.savefailed",
					"Couldn't save the Hearts of Iron IV install path: {0}",
					`${e}`,
				),
			);
			return;
		}
	}

	// After the write, not before it: a rejected write must not leave the in-memory path pointing at a
	// folder the settings do not name. The configuration change this write raises also clears the
	// cache, which would undo an earlier set.
	setInstallPathUri(uri);
	void clearDlcZipCache();
}

function onChangeWorkspaceConfiguration(
	e: vscode.ConfigurationChangeEvent,
): void {
	if (e.affectsConfiguration(`${ConfigurationKey}.installPath`)) {
		clearInstallPathCache();
		void clearDlcZipCache();
		void checkInstallPath();
	}
}

// Every input to the parent list ends in one resolution of the `.mod` dependencies, which tells
// the indexes and the status bar once the list is final rather than once per input.
function onChangeParentModPaths(e: vscode.ConfigurationChangeEvent): void {
	if (e.affectsConfiguration(`${ConfigurationKey}.parentModPaths`)) {
		clearParentModCache();
		void clearDlcZipCache();
		void checkParentModPaths();
		void refreshModDependencies();
	} else if (
		e.affectsConfiguration(`${ConfigurationKey}.modFile`) ||
		e.affectsConfiguration(`${ConfigurationKey}.userDataPath`)
	) {
		void refreshModDependencies();
	}
}

// With `modFile` unset the selected `.mod` is the first one found in the workspace folders, so a
// folder added or removed can change which file the dependencies come from, and where the
// launcher's registry is looked for above it.
function onChangeWorkspaceFolders(_: vscode.WorkspaceFoldersChangeEvent): void {
	// Workspace order determines which copy wins; discard path and parse caches before rebuilding.
	void clearDlcZipCache();
	// A parent that is also a workspace folder is left out of the list, so the list depends on
	// the folders too, even when the dependencies resolve the same.
	clearParentModCache();
	void refreshModDependencies();
}

// An edited `dependencies` block takes effect on save, not on the next reload.
function onSaveTextDocument(document: vscode.TextDocument): void {
	if (document.uri.path.endsWith(".mod")) {
		void refreshModDependencies();
	}
}

class Hoi4UtilsFsProvider implements vscode.FileSystemProvider {
	private onDidChangeFileEventEmitter = new (host().EventEmitter)<
		vscode.FileChangeEvent[]
	>();

	onDidChangeFile: vscode.Event<vscode.FileChangeEvent[]> =
		this.onDidChangeFileEventEmitter.event;

	watch(
		_uri: vscode.Uri,
		_options: { recursive: boolean; excludes: string[] },
	): vscode.Disposable {
		return { dispose: () => {} };
	}

	stat(uri: vscode.Uri): vscode.FileStat | Thenable<vscode.FileStat> {
		return host().workspace.fs.stat(
			host().Uri.joinPath(getInstallPathUri(), trimStart(uri.path, "/")),
		);
	}

	readDirectory(
		uri: vscode.Uri,
	): [string, vscode.FileType][] | Thenable<[string, vscode.FileType][]> {
		return host().workspace.fs.readDirectory(
			host().Uri.joinPath(getInstallPathUri(), trimStart(uri.path, "/")),
		);
	}

	createDirectory(uri: vscode.Uri): void | Thenable<void> {
		throw host().FileSystemError.NoPermissions(uri);
	}

	readFile(uri: vscode.Uri): Uint8Array | Thenable<Uint8Array> {
		return host().workspace.fs.readFile(
			host().Uri.joinPath(getInstallPathUri(), trimStart(uri.path, "/")),
		);
	}

	writeFile(
		uri: vscode.Uri,
		_content: Uint8Array,
		_options: { create: boolean; overwrite: boolean },
	): void | Thenable<void> {
		throw host().FileSystemError.NoPermissions(uri);
	}

	delete(
		uri: vscode.Uri,
		_options: { recursive: boolean },
	): void | Thenable<void> {
		throw host().FileSystemError.NoPermissions(uri);
	}

	rename(
		oldUri: vscode.Uri,
		_newUri: vscode.Uri,
		_options: { overwrite: boolean },
	): void | Thenable<void> {
		throw host().FileSystemError.NoPermissions(oldUri);
	}

	copy(
		source: vscode.Uri,
		_destination: vscode.Uri,
		_options: { overwrite: boolean },
	): void | Thenable<void> {
		throw host().FileSystemError.NoPermissions(source);
	}
}
