import type * as vscode from 'vscode';
import { ContainerWindowType } from '../../hoiformat/gui';
import { HOIPartial } from '../../hoiformat/schema';
import { arrayToMap, jsonForScript } from '../../util/common';
import { debug } from '../../util/debug';
import { escapeAttr, htmlEscape } from '../../util/escape';
import { renderStandaloneWindow } from '../../util/hoi4gui/window';
import { html, previewedFileUriScript, errorPage } from '../../util/html';
import { localize } from '../../util/i18n';
import { LoaderSession } from '../../util/loader/loader';
import { StyleTable, normalizeForStyle } from '../../util/styletable';
import { GuiFileLoader, GuiFileLoaderResult } from "./loader";
import { actionGroupHtml, iconButtonHtml } from "../toolbaricons";
import { RenderContentOptions } from "../loaderpreview";

export async function renderGuiFile(loader: GuiFileLoader, uri: vscode.Uri, webview: vscode.Webview, options?: RenderContentOptions): Promise<string> {
    try {
        const session = new LoaderSession(options?.dependencyChanged ?? false);
        const loadResult = await loader.load(session);
        const loadedLoaders = session.loadedLoaderNames();
        debug('Loader session gui', loadedLoaders);

        const guiFiles = loadResult.result.guiFiles;
        const containerWindows = guiFiles.flatMap(({ file, data }) => data.guitypes.flatMap(gt =>
            [...gt.containerwindowtype, ...gt.windowtype].map(window => ({ window, file: file === loader.file ? undefined : file }))));
        
        if (containerWindows.length === 0) {
            const baseContent = localize('guipreview.nocontainerwindows', 'No containerwindowtype in gui file.');
            return html(webview, baseContent, [ previewedFileUriScript(uri) ], []);
        }

        const styleTable = new StyleTable();
        const baseContent = await renderGuiContainerWindows(containerWindows, styleTable, loadResult.result);

        return html(
            webview,
            baseContent,
            [
                previewedFileUriScript(uri),
                // jsonForScript, not JSON.stringify: the map is keyed by window names read from the
                // workspace, and one containing `</script` would end the inline script.
                { content: 'window.containerWindowToggles = ' + jsonForScript(makeToggleContainerWindowCheckboxes(containerWindows.map(cw => cw.window), styleTable)) + ';' },
                'common.js',
                'guipreview.js',
            ],
            [
                'common.css',
                'codicon.css',
                styleTable,
            ],
        );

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

function makeToggleContainerWindowCheckboxes(containerWindows: HOIPartial<ContainerWindowType>[], styleTable: StyleTable) {
    return arrayToMap(containerWindows.map(cw => {
        return { name: cw.name ?? '', content: makeToggleContainerWindowCheckboxesRecursively(cw, styleTable, '', 0) };
    }), 'name');
}

function makeToggleContainerWindowCheckboxesRecursively(containerWindow: HOIPartial<ContainerWindowType>, styleTable: StyleTable, prefix: string, level: number): string {
    const childWindows = [...containerWindow.containerwindowtype, ...containerWindow.windowtype];
    childWindows.sort((a, b) => (a._index ?? 0) - (b._index ?? 0));
    return childWindows.map(cw => {
        const normalizedName = normalizeForStyle(cw.name ?? '');
        return `<div class="${styleTable.oneTimeStyle('level-' + level, () => 'padding-left: ' + (level * 20) + 'px;')}">
            <input
                type="checkbox"
                id="toggleContainerWindow_${prefix}${normalizedName}"
                containerWindowName="${escapeAttr(cw.name ?? '')}"
                checked="checked"
                class="toggleContainerWindowCheckbox"
            />
        </div>` + makeToggleContainerWindowCheckboxesRecursively(cw, styleTable, prefix + normalizedName + '_', level + 1);
    }).join('');
}
