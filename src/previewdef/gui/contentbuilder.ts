import type * as vscode from 'vscode';
import { ContainerWindowType } from '../../hoiformat/gui';
import { HOIPartial } from '../../hoiformat/schema';
import { debug } from '../../util/debug';
import { escapeAttr, htmlEscape } from '../../util/escape';
import { renderStandaloneWindow } from '../../util/hoi4gui/window';
import { html, previewedFileUriScript, errorPage } from '../../util/html';
import { localize, i18nTableAsScript } from '../../util/i18n';
import { LoaderSession } from '../../util/loader/loader';
import { StyleTable, normalizeForStyle, sortedStyleRules } from '../../util/styletable';
import { GuiFileLoader, GuiFileLoaderResult } from "./loader";
import { actionGroupHtml, iconButtonHtml } from "../toolbaricons";
import { LoaderRender, RenderContentOptions, hashHtml } from "../loaderpreview";

export async function renderGuiFile(loader: GuiFileLoader, uri: vscode.Uri, webview: vscode.Webview, options?: RenderContentOptions): Promise<LoaderRender> {
    try {
        const session = new LoaderSession(options?.dependencyChanged ?? false);
        const loadResult = await loader.load(session);
        const loadedLoaders = session.loadedLoaderNames();
        debug('Loader session gui', loadedLoaders);

        // The page opens on the first window, so the file's own come before those of a `#!gui:` file.
        const guiFiles = [...loadResult.result.guiFiles].sort((a, b) => Number(a.file !== loader.file) - Number(b.file !== loader.file));
        const containerWindows = guiFiles.flatMap(({ file, data }) => data.guitypes.flatMap(gt =>
            [...gt.containerwindowtype, ...gt.windowtype].map(window => ({ window, file: file === loader.file ? undefined : file }))));
        
        if (containerWindows.length === 0) {
            const baseContent = localize('guipreview.nocontainerwindows', 'No containerwindowtype in gui file.');
            return html(webview, baseContent, [ previewedFileUriScript(uri) ], []);
        }

        const styleTable = new StyleTable();
        const baseContent = await renderGuiContainerWindows(containerWindows, styleTable, loadResult.result);

        return {
            html: () => html(
                webview,
                baseContent,
                [
                    previewedFileUriScript(uri),
                    { content: i18nTableAsScript() },
                    'common.js',
                    'guipreview.js',
                ],
                [
                    'common.css',
                    'codicon.css',
                    styleTable,
                ],
            ),
            // The page itself is no identity: its rules come in the order the sprites finished
            // loading, and a change it does not really have reloads the whole panel. Hashed here,
            // because the text holds every picture and the render is kept while the panel is open.
            fingerprint: String(hashHtml(baseContent + sortedStyleRules(styleTable.toRawCss()))),
        };

    } catch (e) {
        return errorPage(webview, uri, e);
    }
}

async function renderGuiContainerWindows(containerWindows: { window: HOIPartial<ContainerWindowType>; file?: string }[], styleTable: StyleTable, loadResult: GuiFileLoaderResult): Promise<string> {
    const gfxFiles = loadResult.gfxFiles;
    const renderedWindows = (await Promise.all(containerWindows.map(({ window, file }) => renderSingleContainerWindow(window, styleTable, gfxFiles, file)))).join('');

    return `
    ${renderTopBar(containerWindows.map(cw => cw.window.name).filter((name): name is string => name !== undefined), styleTable)}
    <div
    id="dragger"
    class="${styleTable.oneTimeStyle('dragger', () => `
        width: 100vw;
        height: 100vh;
        position: fixed;
        left:0;
        top:0;
        background: var(--vscode-editor-background);
    `)}">
    </div>
    <div
    id="mainContent"
    class="${styleTable.oneTimeStyle('mainContent', () => `
        position: absolute;
        left: 0;
        top: 0;
        margin-top: 40px;
    `)}">
        ${renderedWindows}
    </div>`;
}

function renderTopBar(folders: string[], styleTable: StyleTable): string {
    return `<div
    class="${styleTable.oneTimeStyle('folderSelectorBar', () => `
        position: fixed;
        display: flex;
        align-items: flex-start;
        box-sizing: content-box;
        padding-top: 9px;
        padding-left: 20px;
        width: calc(100% - 20px);
        height: 30px;
        top: 0;
        left: 0;
        background: var(--vscode-editor-background);
        border-bottom: 1px solid var(--vscode-panel-border);
        z-index: 10;
    `)}">
        <label for="folderSelector" class="${styleTable.oneTimeStyle('folderSelectorLabel', () => `margin-right:5px`)}">
            ${localize('guipreview.containerWindow', 'Container Window: ')}
        </label>
        <div class="select-container">
            <select
                id="folderSelector"
                type="text"
                class="${styleTable.oneTimeStyle('folderSelector', () => `min-width:200px`)}"
            >
                ${folders.map(folder => `<option value="containerwindow_${escapeAttr(folder)}">${htmlEscape(folder)}</option>`)}
            </select>
        </div>
        ${actionGroupHtml({
            refresh: iconButtonHtml('refresh', localize, { domId: 'refresh' }),
            containerWindows: iconButtonHtml('containerWindows', localize, { domId: 'toggleVisibility', on: false }),
        })}
    </div>
    <div
    id="toggleVisibilityContent"
    class="${styleTable.oneTimeStyle('toggleVisibilityContent', () => `
        position: fixed;
        margin-top: 10px;
        width: 100%;
        height: 200px;
        top: 30px;
        left: 0;
        background: var(--vscode-editor-background);
        border-bottom: 1px solid var(--vscode-panel-border);
        z-index: 10;
        overflow: auto;
        display: none;
    `)}">
        <div id="toggleVisibilityContentInner" class="${styleTable.oneTimeStyle('toggleVisibilityContentInner', () => `
            padding-left: 20px;
        `)}">
        </div>
    </div>`;
}

async function renderSingleContainerWindow(
    containerWindow: HOIPartial<ContainerWindowType>,
    styleTable: StyleTable,
    gfxFiles: string[],
    file: string | undefined,
): Promise<string> {
    // The drawing itself is shared with the decision preview, which renders the window a
    // `scripted_gui` category is replaced by; only the wrapper below is this preview's own.
    const { html } = await renderStandaloneWindow(containerWindow, styleTable, gfxFiles, { file });

    return `<div
        id="containerwindow_${escapeAttr(containerWindow.name ?? '')}"
        class="
            containerwindow
            containerwindow_${normalizeForStyle(containerWindow.name ?? '')}
            ${styleTable.style('displayNone', () => `display:none;`)}"
    >
        ${html}
    </div>`;
}
