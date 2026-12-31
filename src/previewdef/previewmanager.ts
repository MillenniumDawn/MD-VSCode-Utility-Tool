import type * as vscode from 'vscode';
import { host } from '../util/host';
import { focusTreePreviewDef } from './focustree';
import { localize } from '../util/i18n';
import { gfxPreviewDef } from './gfx';
import { Commands, ConfigurationKey, WebviewType, ContextName } from '../constants';
import { technologyPreviewDef } from './technology';
import { matchPathEnd } from '../util/nodecommon';
import { invalidateFileDiscoveryCache } from '../util/fileloader';
import { onDidSelectInstallPath } from '../util/installpath';
import { onDidChangeParentMods } from '../util/parentmods';
import { debounceByInput } from '../util/common';
import { debug, error } from '../util/debug';
import { resumeIndexing } from '../util/indexBuild';
import { PreviewBase } from './previewbase';
import { contextContainer, setVscodeContext } from '../context';
import { basename, getDocumentByUri, previewWebviewOptions } from '../util/vsccommon';
import { worldMapPreviewDef } from './worldmap';
import { eventPreviewDef } from './event';
import minBy from 'lodash/minBy';
import debounce from 'lodash/debounce';
import { guiPreviewDef } from './gui';
import { mioPreviewDef } from './mio';
import { ideaPreviewDef } from './idea';
import { decisionPreviewDef } from './decision';
import { characterPreviewDef } from './character';
import { bopPreviewDef } from './bop';
import { PreviewProviderDef, PreviewType, previewFiles } from './definition';

const previewDefs: Record<PreviewType, PreviewProviderDef> = {
    focustree: focusTreePreviewDef,
    gfx: gfxPreviewDef,
    technology: technologyPreviewDef,
    worldmap: worldMapPreviewDef,
    event: eventPreviewDef,
    gui: guiPreviewDef,
    mio: mioPreviewDef,
    idea: ideaPreviewDef,
    decision: decisionPreviewDef,
    character: characterPreviewDef,
    bop: bopPreviewDef,
};

// The settings that decide which copy of a file is read. The parent mods are not among them: they
// report a change themselves, once the folders behind it are known.
const sourceSettings = ['installPath', 'loadDlcContents', 'modFile'];

export class PreviewManager implements vscode.WebviewPanelSerializer {
    private _previews: Record<string, PreviewBase> = {};

    // In the order of previewFiles: of two previews that answer alike, the one listed first there wins.
    private _previewProviders: PreviewProviderDef[] = (Object.keys(previewFiles) as PreviewType[]).map(type => previewDefs[type]);

    // Keyed by the joined path so previews sharing a dependency share one entry; a Map keyed by
    // the segment arrays themselves could never hit, and every document change then matched the
    // path against one entry per preview per dependency.
    private _updateSubscriptions: Map<string, { segments: string[]; previews: PreviewBase[] }> = new Map();

    public register(): vscode.Disposable {
        const disposables: vscode.Disposable[] = [];
        disposables.push(host().commands.registerCommand(Commands.Preview, this.showPreview, this));
        disposables.push(host().workspace.onDidCloseTextDocument(this.onCloseTextDocument, this));
        disposables.push(host().workspace.onDidChangeTextDocument(this.onChangeTextDocument, this));
        disposables.push(host().workspace.onDidCreateFiles(this.onFilesChanged, this));
        disposables.push(host().workspace.onDidDeleteFiles(this.onFilesChanged, this));
        const files = host().workspace.createFileSystemWatcher('**/*.{txt,[gG][fF][xX]}', false, true, false);
        disposables.push(files, files.onDidCreate(uri => this.onFileAddedOrRemoved(uri)),
            files.onDidDelete(uri => this.onFileAddedOrRemoved(uri)));
        disposables.push(host().workspace.onDidChangeConfiguration(e => {
            if (sourceSettings.some(setting => e.affectsConfiguration(`${ConfigurationKey}.${setting}`))) {
                this.refreshPreviews();
            }
        }));
        disposables.push(host().workspace.onDidChangeWorkspaceFolders(() => this.refreshPreviews()));
        disposables.push(onDidSelectInstallPath(() => this.refreshPreviews()));
        disposables.push(onDidChangeParentMods(e => {
            if (e.folders) {
                this.refreshPreviews();
            }
        }));
        disposables.push(host().window.onDidChangeActiveTextEditor(this.updateHoi4PreviewContextValue, this));
        disposables.push(host().window.registerWebviewPanelSerializer(WebviewType.Preview, this));
        disposables.push(new (host().Disposable)(() => {
            this.refreshActiveEditorContext.cancel();
            this.refreshPreviews.cancel();
        }));

        // Trigger context value setting
        this.updateHoi4PreviewContextValue(host().window.activeTextEditor);

        return host().Disposable.from(...disposables);
    }

    public async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
        const uriStr = (state as { uri?: unknown } | undefined)?.uri;
        if (typeof uriStr !== 'string' || !uriStr) {
            panel.dispose();
            debug(`dispose panel ??? because uri not exist`);
            return;
        }

        try {
            const uri = host().Uri.parse(uriStr, true);
            await host().workspace.openTextDocument(uri);
            await this.showPreviewImpl(uri, panel);
        } catch (e) {
            error(e);
            panel.dispose();
            debug(`dispose panel ${uriStr} because reopen error`);
        }
    }

    private showPreview(uri?: vscode.Uri, options?: { browserSmoke?: boolean }): Promise<unknown> {
        return this.showPreviewImpl(uri, undefined, options);
    }

    private onCloseTextDocument(document: vscode.TextDocument): void {
        if (!host().window.visibleTextEditors.some(e => e.document.uri.toString() === document.uri.toString())) {
            const key = document.uri.toString();
            this._previews[key]?.panel.dispose();
            debug(`dispose panel ${key} because text document closed`);
        }

        this.updatePreviewItemsInSubscription(document.uri);
    }

    private onFilesChanged(e: vscode.FileCreateEvent | vscode.FileDeleteEvent): void {
        for (const uri of e.files) {
            this.onFileAddedOrRemoved(uri);
        }
    }

    private onFileAddedOrRemoved(uri: vscode.Uri): void {
        invalidateFileDiscoveryCache();
        if (uri.path.toLowerCase().endsWith('.gfx')) {
            // No preview can list a file it has not seen, and any of them may miss a sprite it brings.
            this.refreshPreviews();
        } else {
            this.updatePreviewItemsInSubscription(uri);
        }
    }

    // Renders every open preview again, for a change that none of them lists as a dependency.
    private refreshPreviews = debounce(
        (): void => {
            invalidateFileDiscoveryCache();
            for (const preview of Object.values(this._previews)) {
                const document = getDocumentByUri(preview.uri);
                if (document) {
                    void preview.onDocumentChange(document, true);
                }
            }
        },
        1000,
        { trailing: true });

    private onChangeTextDocument(e: vscode.TextDocumentChangeEvent): void {
        const document = e.document;
        const key = document.uri.toString();
        const preview = this._previews[key];
        if (preview !== undefined) {
            this.updatePreviewItem(preview, document);
        }

        this.updatePreviewItemsInSubscription(document.uri);

        // Several providers decide from the text, not the path, so an edit can make the active
        // file previewable or stop it being so without any change of editor.
        if (e.contentChanges.length > 0 && key === host().window.activeTextEditor?.document.uri.toString()) {
            this.refreshActiveEditorContext();
        }
    }

    private refreshActiveEditorContext = debounce(
        () => this.updateHoi4PreviewContextValue(host().window.activeTextEditor),
        500,
        { trailing: true });

    private updateHoi4PreviewContextValue(textEditor: vscode.TextEditor | undefined): void {
        let shouldShowPreviewButton = false;
        let hoi4PreviewType = '';
        if (textEditor) {
            const provider = this.findPreviewProvider(textEditor.document);
            if (provider) {
                shouldShowPreviewButton = true;
                hoi4PreviewType = provider.type;
            }
        }

        setVscodeContext(ContextName.ShouldShowHoi4Preview, shouldShowPreviewButton);
        setVscodeContext(ContextName.ShouldHideHoi4Preview, !shouldShowPreviewButton);
        setVscodeContext(ContextName.Hoi4PreviewType, hoi4PreviewType);
    }

    private async showPreviewImpl(requestUri?: vscode.Uri, panel?: vscode.WebviewPanel, options?: { browserSmoke?: boolean }): Promise<unknown> {
        let document: vscode.TextDocument | undefined;
        if (requestUri === undefined) {
            document = host().window.activeTextEditor?.document;
        } else {
            document = getDocumentByUri(requestUri);
            if (document === undefined) {
                // The explorer context menu hands us a file that need not be open in an editor, and
                // getDocumentByUri only scans the already-open ones. Loading it here costs no editor
                // tab -- openTextDocument does not show one -- and lets the menu reach the same path
                // the title-bar button does.
                try {
                    document = await host().workspace.openTextDocument(requestUri);
                } catch (e) {
                    error(e);
                }
            }
        }

        if (document === undefined) {
            if (requestUri === undefined) {
                void host().window.showErrorMessage(localize('preview.noactivedoc', "No active document."));
            } else {
                void host().window.showErrorMessage(localize('preview.cantfinddoc', "Can't find opened document {0}.", requestUri?.toString()));
            }
            panel?.dispose();
            debug(`dispose panel ${requestUri} because document not opened`);
            return;
        }

        resumeIndexing();

        const uri = document.uri;
        const key = uri.toString();
        const existingPreview = this._previews[key];
        if (existingPreview) {
            existingPreview.panel.reveal();
            panel?.dispose();
            debug(`dispose panel ${uri} because preview already open`);
            return;
        }

        const previewProvider = this.findPreviewProvider(document);
        if (!previewProvider) {
            const types = this._previewProviders
                .filter(p => p.isEnabled?.() !== false)
                .map(p => p.displayName())
                .join(', ');
            void host().window.showInformationMessage(
                localize('preview.cantpreviewfile', "Can't preview this file.\nValid types: {0}.", types));
            panel?.dispose();
            debug(`dispose panel ${uri} because no preview provider`);
            this.updateHoi4PreviewContextValue(host().window.activeTextEditor);
            return;
        }

        if ('onPreview' in previewProvider) {
            return previewProvider.onPreview(document);
        }

        const filename = basename(uri);
        const webviewOptions = previewWebviewOptions();
        panel = panel ?? host().window.createWebviewPanel(
            WebviewType.Preview,
            localize('preview.viewtitle', "HOI4: {0}", filename),
            host().ViewColumn.Beside,
            webviewOptions
        );
        // A panel restored from a session that predates the scoped roots carries the wide default.
        panel.webview.options = webviewOptions;

        if (contextContainer.current) {
            panel.iconPath = {
                light: host().Uri.joinPath(contextContainer.current.extensionUri, 'static/preview-right-light.svg'),
                dark: host().Uri.joinPath(contextContainer.current.extensionUri, 'static/preview-right-dark.svg'),
            };
        }

        const browserSmoke = options?.browserSmoke === true && previewProvider.type === 'event'
            && contextContainer.current?.extensionMode === host().ExtensionMode.Test;
        let previewItem: PreviewBase;
        try {
            previewItem = new previewProvider.previewConstructor(uri, panel, browserSmoke);
        } catch (e) {
            panel.dispose();
            error(e);
            void host().window.showErrorMessage(localize('preview.openfailed', 'Could not open preview: {0}', e instanceof Error ? e.message : String(e)));
            return;
        }
        this._previews[key] = previewItem;

        previewItem.onDispose(() => {
            const preview = this._previews[key];
            if (preview) {
                this.removePreviewFromSubscription(preview);
                delete this._previews[key];
            }
        });

        previewItem.onDependencyChanged((newDep) => {
            this.removePreviewFromSubscription(previewItem);
            this.addPreviewToSubscription(previewItem, newDep);
        });

        if (browserSmoke) {
            await previewItem.initializePanelContent(document);
            return previewItem.waitForBrowserSmokeRender();
        }
        void previewItem.initializePanelContent(document);
    }

    private findPreviewProvider(document: vscode.TextDocument): PreviewProviderDef | undefined {
        return minBy(
            this._previewProviders
                .map(p => ({ provider: p, priority: p.canPreview(document) }))
                .filter((value): value is ({ provider: PreviewProviderDef; priority: number }) => value.priority !== undefined),
            value => value.priority)?.provider;
    }

    private addPreviewToSubscription(previewItem: PreviewBase, dependency: string[]): void {
        for (const d of Object.values(dependency)) {
            const segments = d.split('/').filter(v => v);
            // matchPathEnd compares case-insensitively, so two spellings of one path are one entry.
            const key = segments.join('/').toLowerCase();
            const subscription = this._updateSubscriptions.get(key);
            if (subscription) {
                subscription.previews.push(previewItem);
            } else {
                this._updateSubscriptions.set(key, { segments, previews: [ previewItem ] });
            }
        }
    }

    private removePreviewFromSubscription(previewItem: PreviewBase): void {
        for (const [key, subscription] of this._updateSubscriptions.entries()) {
            if (subscription.previews.includes(previewItem)) {
                const previews = subscription.previews.filter(v => v !== previewItem);
                if (previews.length === 0) {
                    this._updateSubscriptions.delete(key);
                } else {
                    subscription.previews = previews;
                }
            }
        }
    }

    // A preview that depends on both a file and a glob over it matches twice, and would render twice.
    private getPreviewItemsNeedsUpdate(uri: string): PreviewBase[] {
        const result = new Set<PreviewBase>();
        for (const subscription of this._updateSubscriptions.values()) {
            if (matchPathEnd(uri, subscription.segments)) {
                for (const preview of subscription.previews) {
                    result.add(preview);
                }
            }
        }

        return [...result];
    }

    private updatePreviewItemsInSubscription = debounceByInput(
        (uri: vscode.Uri): void => {
            for (const otherPreview of this.getPreviewItemsNeedsUpdate(uri.toString())) {
                if (uri.toString() === otherPreview.uri.toString()) {
                    continue;
                }
                const otherDocument = getDocumentByUri(otherPreview.uri);
                if (otherDocument) {
                    // A dependency (not the preview's own file) changed. Flag it so a preview whose
                    // fingerprints can't see the change (e.g. a focus tree when a dependency .gfx
                    // swaps a sprite's texturefile) still refreshes instead of skipping.
                    void otherPreview.onDocumentChange(otherDocument, true);
                }
            }
        },
        uri => uri.toString(),
        1000,
        { trailing: true });

    private updatePreviewItem = debounceByInput(
        (previewItem: PreviewBase, document: vscode.TextDocument) => {
            if (!previewItem.isDisposed) {
                void previewItem.onDocumentChange(document);
            }
        },
        (preview) => preview.uri.toString(),
        1000,
        { trailing: true });
}

export const previewManager = new PreviewManager();
