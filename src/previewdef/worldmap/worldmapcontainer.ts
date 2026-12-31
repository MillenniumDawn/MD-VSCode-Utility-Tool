import type * as vscode from 'vscode';
import { host } from '../../util/host';
import { Commands, ConfigurationKey, WebviewType } from '../../constants';
import { WorldMap } from './worldmap';
import { contextContainer } from '../../context';
import { localize } from '../../util/i18n';
import { resumeIndexing } from '../../util/indexBuild';
import { getConfiguration, isFile, previewWebviewOptions } from '../../util/vsccommon';

export class WorldMapContainer implements vscode.WebviewPanelSerializer {
    private worldMap: WorldMap | undefined = undefined;
    // The documents changed while open, whose close may discard what the map shows.
    private changedDocuments = new Set<string>();

    public register(): vscode.Disposable {
        const disposables: vscode.Disposable[] = [];
        disposables.push(host().commands.registerCommand(Commands.PreviewWorld, this.openPreview, this));
        disposables.push(host().window.registerWebviewPanelSerializer(WebviewType.PreviewWorldMap, this));
        disposables.push(host().workspace.onDidCloseTextDocument(this.onCloseTextDocument, this));
        disposables.push(host().workspace.onDidChangeTextDocument(this.onChangeTextDocument, this));
        // The supply-area flag is written into the open panel's page once at render, so a change
        // of the setting updates the panel in place: the loader re-reads the setting and the page
        // gets the new flag pushed.
        disposables.push(host().workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration(`${ConfigurationKey}.enableSupplyArea`)) {
                void this.worldMap?.onEnableSupplyAreaChanged();
            }
        }));
        return host().Disposable.from(...disposables);
    }

    public openPreview(): Promise<void> {
        return this.openWorldMapView();
    }

    public deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel, _state: unknown): Promise<void> {
        return this.openWorldMapView(webviewPanel);
    }

    private async openWorldMapView(panel?: vscode.WebviewPanel): Promise<void> {
        resumeIndexing();
        if (this.worldMap) {
            this.worldMap.panel?.reveal();
            panel?.dispose();
            return;
        }

        const webviewOptions = previewWebviewOptions();
        panel = panel ?? host().window.createWebviewPanel(
            WebviewType.PreviewWorldMap,
            localize('worldmap.preview.title', 'Preview World Map'),
            host().ViewColumn.Active,
            {
                ...webviewOptions,
                retainContextWhenHidden: getConfiguration().worldMapRetainContextWhenHidden !== false,
            }
        );
        // A panel restored from a session that predates the scoped roots carries the wide default.
        panel.webview.options = webviewOptions;

        panel.onDidDispose(() => {
            if (this.worldMap?.panel === panel) {
                this.worldMap?.dispose();
                this.worldMap = undefined;
            }
        });

        if (contextContainer.current) {
            panel.iconPath = {
                light: host().Uri.joinPath(contextContainer.current.extensionUri, 'static/preview-right-light.svg'),
                dark: host().Uri.joinPath(contextContainer.current.extensionUri, 'static/preview-right-dark.svg'),
            };
        }

        this.worldMap = new WorldMap(panel);
        this.worldMap.initialize();
    }

    private onChangeTextDocument(e: vscode.TextDocumentChangeEvent): void {
        this.changedDocuments.add(e.document.uri.toString());
        this.worldMap?.onDocumentChange(e.document.uri);
    }

    private async onCloseTextDocument(document: vscode.TextDocument): Promise<void> {
        // Closing a file that was only read changes nothing, but a deleted or renamed one is only
        // noticed here.
        const changed = this.changedDocuments.delete(document.uri.toString());
        const worldMap = this.worldMap;
        if (worldMap && (changed || !(await isFile(document.uri))) && this.worldMap === worldMap) {
            worldMap.onDocumentChange(document.uri);
        }
    }
}
