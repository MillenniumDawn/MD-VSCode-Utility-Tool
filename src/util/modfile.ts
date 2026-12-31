import type * as vscode from "vscode";
import { host } from "./host";
import * as path from "path";
import { ConfigurationKey, Commands } from "../constants";
import { PromiseCache } from "./cache";
import { error } from "./debug";
import { localize } from "./i18n";
import { statusBarIcon } from "../previewdef/toolbaricons";
import {
	clearParentModCache,
	getParentModUris,
	getUnresolvedDependencies,
	onDidChangeParentMods,
} from "./parentmods";
import {
	basename,
	fileOrUriStringToUri,
	getConfiguration,
	uriToFilePathWhenPossible,
	isFile,
	readDir,
} from "./vsccommon";

export const modFileStatusContainer: { current: vscode.StatusBarItem | null } =
	{
		current: null,
	};

export const workspaceModFilesCache = new PromiseCache({
	factory: getWorkspaceModFiles,
	life: 10 * 1000,
});

type ModFileError = "missing" | "unreadable";

// What the item last showed, so a redraw for a reason unrelated to the mod file -- the parent list
// changed -- keeps the error marker rather than resetting it to "fine" until the next real check.
let lastStatus: { modFile: vscode.Uri | undefined; error: ModFileError | undefined } = {
	modFile: undefined,
	error: undefined,
};

let statusCheckSequence = 0;
let latestSelectionCheck = 0;
let latestAppliedCheck = 0;

// Both the existence check and previews' descriptor reads can update the item. Number them
// before their first await so an older result cannot replace the status a newer check drew.
export function beginModFileStatusCheck(): number {
	return ++statusCheckSequence;
}

export function registerModFile(): vscode.Disposable {
	const disposables: vscode.Disposable[] = [];
	disposables.push(
		host().commands.registerCommand(Commands.SelectModFile, selectModFile),
	);
	disposables.push(
		(modFileStatusContainer.current = host().window.createStatusBarItem(
			host().StatusBarAlignment.Left,
			50,
		)),
	);
	disposables.push(
		host().workspace.onDidChangeConfiguration(onChangeWorkspaceConfiguration),
	);
	disposables.push(onDidChangeParentMods(redrawSelectedModFileStatus));
	disposables.push(
		new (host().Disposable)(() => {
			modFileStatusContainer.current = null;
		}),
	);

	// Initial status bar
	void checkAndUpdateModFileStatus(
		fileOrUriStringToUri(getConfiguration().modFile),
	);
	return host().Disposable.from(...disposables);
}

export function updateSelectedModFileStatus(
	modFile: vscode.Uri | undefined,
	error?: ModFileError,
	check = beginModFileStatusCheck(),
): void {
	if (check < latestSelectionCheck || check < latestAppliedCheck) {
		return;
	}
	latestAppliedCheck = check;
	lastStatus = { modFile, error };
	redrawSelectedModFileStatus();
}

/** Redraws the item with the mod file and error state it last showed. */
export function redrawSelectedModFileStatus(): void {
	const { modFile, error } = lastStatus;
	if (modFileStatusContainer.current) {
		const modName = modFileStatusContainer.current;
		const parents = getParentModUris();
		// The parent mods ride along on this item rather than getting one of their own: they are
		// part of what "the working mod" resolves to, and a second item costs status bar space.
		const parentSuffix = parents.length > 0 ? ` +${parents.length}` : "";
		const parentTooltip =
			parents
				.map(
					(parent) =>
						"\n" +
						localize("modfile.extends", "Extends: {0}", uriToFilePathWhenPossible(parent)),
				)
				.join("") +
			getUnresolvedDependencies()
				.map(
					(name) =>
						"\n" +
						localize(
							"modfile.unresolveddependency",
							"Unresolved dependency: {0}",
							name,
						),
				)
				.join("");
		if (modFile) {
			const modFileName = basename(modFile, ".mod");
			modName.command = Commands.SelectModFile;
			// The error icon alone does not say what is wrong, so the text says it too.
			modName.text = error
				? statusBarIcon("modFileError") + " " + modFileName + " " +
					localize("modfile.cannotread", "(cannot read)") + parentSuffix
				: statusBarIcon("modFile") + " " + modFileName + parentSuffix;
			modName.tooltip =
				(error
					? localize("modfile.errorreading", "Error reading this file: ")
					: "") +
				uriToFilePathWhenPossible(modFile) +
				parentTooltip;
			modName.show();
		} else {
			modName.command = Commands.SelectModFile;
			modName.text =
				statusBarIcon("modFile") + " " +
				localize("modfile.nomodfile", "(No mod descriptor)") +
				parentSuffix;
			modName.tooltip =
				localize("modfile.clicktoselect", "Click to select a mod file...") +
				parentTooltip;
			modName.show();
		}
	}
}

function onChangeWorkspaceConfiguration(
	e: vscode.ConfigurationChangeEvent,
): void {
	if (e.affectsConfiguration(`${ConfigurationKey}.modFile`)) {
		void checkAndUpdateModFileStatus(
			fileOrUriStringToUri(getConfiguration().modFile),
		);
	} else if (e.affectsConfiguration(`${ConfigurationKey}.parentModPaths`)) {
		// This listener is registered ahead of the one in hoifs.ts that owns the cache, so drop
		// it here too or the item redraws with the old list. The resolved dependencies redraw
		// through onDidChangeParentMods once hoifs.ts has re-resolved them.
		clearParentModCache();
		redrawSelectedModFileStatus();
	}
}

async function checkAndUpdateModFileStatus(
	modFile: vscode.Uri | undefined,
): Promise<void> {
	const check = beginModFileStatusCheck();
	// A new selection invalidates older reads immediately, even if its own check is pending.
	latestSelectionCheck = check;
	let selected = modFile;
	if (selected === undefined) {
		// Drawn before the folders are searched, so the item is there even if that fails.
		updateSelectedModFileStatus(undefined, undefined, check);
		try {
			selected = await getSelectedModFileUri();
		} catch (e) {
			error(e);
		}
		if (selected === undefined) {
			return;
		}
	}

	const missing = !(await isFile(selected));
	if (check !== latestSelectionCheck) {
		return;
	}

	updateSelectedModFileStatus(selected, missing ? "missing" : undefined, check);
	// A later preview can find the file even if it cannot read or parse it.
	if (
		missing && modFile !== undefined && lastStatus.error === "missing" &&
		lastStatus.modFile?.toString() === modFile.toString()
	) {
		void host().window.showErrorMessage(
			localize("modfile.filenotexist", "The mod file does not exist: {0}", uriToFilePathWhenPossible(modFile)),
		);
	}
}

export function pickedFirst(
	a: vscode.QuickPickItem,
	b: vscode.QuickPickItem,
): number {
	return Boolean(a.picked) === Boolean(b.picked) ? 0 : a.picked ? -1 : 1;
}

async function selectModFile(): Promise<void> {
	// The pick is stored as a workspace setting, and Restricted Mode ignores that one: the status bar
	// would name a mod the previews do not use.
	if (!host().workspace.isTrusted) {
		await explainRestrictedModFile();
		return;
	}

	const conf = getConfiguration();
	const modFileInspect = conf.inspect<string>("modFile");
	const globalValue = modFileInspect?.globalValue;
	const globalUri = fileOrUriStringToUri(globalValue);
	const globalPath = globalUri ? uriToFilePathWhenPossible(globalUri) : globalValue;
	const modsList: (vscode.QuickPickItem & { selectModFile?: true })[] =
		!globalPath
			? []
			: [
					{
						label: path.basename(globalPath, ".mod"),
						description: localize("modfile.globalsetting", "Global setting"),
						detail: globalPath,
					},
				];

	// The setting may be quoted; resolve it the way the rest of the extension does, so it matches
	// the workspace rows and does not come back as a second "Workspace setting" row.
	const pathKey = (p: string): string | undefined =>
		fileOrUriStringToUri(p)?.toString();
	const selectedUri = fileOrUriStringToUri(conf.modFile);
	let selected = selectedUri ? uriToFilePathWhenPossible(selectedUri) : "";

	workspaceModFilesCache.clear();
	const workspaceFolders = host().workspace.workspaceFolders;
	if (workspaceFolders) {
		for (const workspaceFolder of workspaceFolders) {
			const workspaceFolderPath = workspaceFolder.uri;
			const mods = await workspaceModFilesCache.get(
				workspaceFolderPath.toString(),
			);
			const firstMod = mods[0];
			if (selected === "" && firstMod !== undefined) {
				selected = uriToFilePathWhenPossible(firstMod);
			}
			modsList.push(
				...mods.map((mod) => ({
					label: basename(mod, ".mod"),
					description: localize(
						"modfile.infolder",
						"In folder {0}",
						basename(workspaceFolderPath),
					),
					detail: uriToFilePathWhenPossible(mod),
				})),
			);
		}
	}

	const selectedKey = pathKey(selected);
	modsList.forEach((r) =>
		r.detail !== undefined && pathKey(r.detail) === selectedKey
			? (r.picked = true)
			: undefined,
	);
	if (modsList.every((r) => !r.picked) && selected !== "") {
		modsList.push({
			label: path.basename(selected, ".mod"),
			description: localize("modfile.workspacesetting", "Workspace setting"),
			detail: selected,
			picked: true,
		});
	}

	modsList.sort(pickedFirst);

	modsList.push({
		label: localize("modfile.select", "Browse a .mod file..."),
		selectModFile: true,
	});

	const title = localize("modfile.selectworkingmod", "Select working mod");
	const selectResult = await host().window.showQuickPick(modsList, {
		placeHolder: title,
	});

	if (selectResult) {
		let modPath = selectResult.detail;
		if (selectResult.selectModFile) {
			const result = await host().window.showOpenDialog({
				title,
				// macOS shows no title on a file dialog, only the button.
				openLabel: title,
				filters: { [localize("modfile.type", "Mod file")]: ["mod"] },
			});
			const selectedMod = result?.[0];
			if (selectedMod !== undefined) {
				modPath = uriToFilePathWhenPossible(selectedMod);
			} else {
				return;
			}
		}

		const stored =
			modPath === modFileInspect?.globalValue ? undefined : modPath;
		try {
			await conf.update("modFile", stored, host().ConfigurationTarget.Workspace);
		} catch (e) {
			// With no workspace open the write rejects, and the status bar must not show a mod that was
			// never stored.
			error(e);
			void host().window.showErrorMessage(
				localize(
					"modfile.savefailed",
					"Couldn't save the working mod file: {0}",
					`${e}`,
				),
			);
			return;
		}

		void checkAndUpdateModFileStatus(
			modPath ? fileOrUriStringToUri(modPath) : undefined,
		);
	}
}

async function explainRestrictedModFile(): Promise<void> {
	const manageTrust = localize("modfile.managetrust", "Manage Workspace Trust");
	const choice = await host().window.showInformationMessage(
		localize(
			"modfile.untrusted",
			"You can't pick a mod file in Restricted Mode. The path settings of this folder are ignored until you trust it.",
		),
		manageTrust,
	);
	if (choice === manageTrust) {
		await host().commands.executeCommand("workbench.trust.manage");
	}
}

/**
 * The `.mod` file the extension works from: the `modFile` setting when set, else the first `.mod`
 * in the first workspace folder that has one. Undefined when there is neither; the file is not
 * checked to exist here.
 */
export async function getSelectedModFileUri(): Promise<vscode.Uri | undefined> {
	const conf = getConfiguration();
	if (conf.modFile !== "") {
		return fileOrUriStringToUri(conf.modFile);
	}

	const workspaceFolders = host().workspace.workspaceFolders;
	if (workspaceFolders) {
		for (const workspaceFolder of workspaceFolders) {
			const mods = await workspaceModFilesCache.get(
				workspaceFolder.uri.toString(),
			);
			if (mods.length > 0) {
				return mods[0];
			}
		}
	}

	return undefined;
}

async function getWorkspaceModFiles(uriString: string): Promise<vscode.Uri[]> {
	const uri = host().Uri.parse(uriString);
	const items = await readDir(uri);
	return items
		.filter((i) => i.endsWith(".mod"))
		.map((i) => host().Uri.joinPath(uri, i));
}
