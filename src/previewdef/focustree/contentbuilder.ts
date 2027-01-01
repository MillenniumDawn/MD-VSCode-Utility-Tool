import type * as vscode from 'vscode';
import { FocusTree, Focus, FocusTreeShortcut, focusTreesToDisplay } from './schema';
import { getSpriteByGfxName, getSpriteSources, getTextureSource, Image, getImageByPath, iconResolveStats, resetIconResolveStats } from '../../util/image/imagecache';
import { localize, i18nTableAsScript } from '../../util/i18n';
import { randomString, mapLimit, jsonForScript, CancelledError, CancellationLike, UserError, throwIfCancelled } from '../../util/common';
import { HOIPartial, toNumberLike, toStringAsSymbolIgnoreCase } from '../../hoiformat/schema';
import { HoiSyntaxError } from '../../hoiformat/hoiparser';
import { errorPage, escapeAttr, html, htmlEscape, previewedFileUriScript } from '../../util/html';
import { GridBoxType, IconType, ButtonType, ContainerWindowType, InstantTextBoxType } from '../../hoiformat/gui';
import { FocusTreeLoader, FocusTreeLoaderResult, ProgressCallback } from './loader';
import { LoaderSession } from '../../util/loader/loader';
import { debug, error } from '../../util/debug';
import { StyleTable, normalizeForStyle } from '../../util/styletable';
import { getFlags } from '../../util/featureflags';
import flatMap from 'lodash/flatMap';
import uniq from 'lodash/uniq';
import { getLocalisedTextQuick } from "../../util/localisationIndex";
import { getDefaultTitlebarImage, getFocusTitlebarImage, getFocusOverlayImage, loadFocusTitlebarStyles } from "./titlebar";
import { renderContainerWindow, RenderChildTypeMap } from "../../util/hoi4gui/containerwindow";
import { calculateBBox, ParentInfo } from "../../util/hoi4gui/common";
import { renderInstantTextBox } from "../../util/hoi4gui/instanttextbox";
import { renderSprite } from "../../util/hoi4gui/nodecommon";
import { registerTraceStyles } from "../../util/hoi4gui/tracestyles";
import { exclusiveLinkClass, registerExclusiveLinkStyles } from "../../util/hoi4gui/exclusivelink";
import { loadExclusiveLinkImages, nationalFocusViewGfxFile } from "../../util/hoi4gui/exclusivelinkimages";
import { registerFocusLinkStyles } from "../../util/hoi4gui/focuslink";
import { loadFocusLinkImages } from "../../util/hoi4gui/focuslinkimages";
import { FocusItemLayout, FocusShortcutGui, FocusTreeLayout, focusTreeGridBoxFor, standardFocusTreeLayout } from "./layout";
import { actionGroupHtml, iconButtonHtml, iconClassOf } from "../toolbaricons";
import { describeParseFailure, Logger } from "../../util/logger";
import { TOOLBAR_HEIGHT, shrinkingDropdownHtml, toolbarWrapper, traceStatusHtml, warningPanelHtml, searchHtml } from "../toolbarparts";
import { spriteIconStyle } from "../iconstyle";

const defaultFocusIcon = 'gfx/interface/goals/goal_unknown.dds';

// LoaderSession.throwIfCancelled's message. The loader keeps throwing its pinned UserError for a
// cancelled session, so the type cannot tell a cancelled session from another loader failure; the
// message can.
const loadSessionCancelledMessage = 'Load session cancelled.';

// Caps how many focus/inlay renders run concurrently.
const renderConcurrency = 8;

interface FocusTreeUpdatePayload {
    focusTrees: FocusTree[];
    renderedFocus: Record<string, string>;
    renderedInlayWindows: Record<string, string>;
    gridBox: HOIPartial<GridBoxType>;
    useConditionInFocus: boolean;
    xGridSize: number;
    layout: FocusTreeLayout;
    // Each tree's shortcut buttons, by tree index and then shortcut index. Kept beside the trees
    // rather than on them, so the parsed trees stay the ones the partial-update fingerprint was taken from.
    renderedShortcuts: string[][];
    // The content of the button that folds the shortcuts away.
    renderedShortcutToggle: string;
}

export interface FocusTreePayload extends FocusTreeUpdatePayload {
    styleTable: StyleTable;
    styleNonce: string;
    toolbarFlags: ToolbarFlags;
}

// Both passes call this. Without textures the link classes fall back to plain lines, so the structure pass still draws links.
async function registerTreeLinkStyles(styleTable: StyleTable, layout: FocusTreeLayout, gfxFiles: string[], resolveIcons: boolean): Promise<void> {
    const gui = resolveIcons && layout.mode === 'gui' ? layout : undefined;
    const files = gui ? [nationalFocusViewGfxFile, ...gfxFiles] : undefined;
    const exclusiveImages = resolveIcons ? await loadExclusiveLinkImages(gui?.exclusive.sprites, files) : undefined;
    registerExclusiveLinkStyles(styleTable, exclusiveImages, layout.spacing.x, {
        startX: layout.exclusive.startX,
        endX: layout.exclusive.endX,
        y: layout.exclusive.offsetY,
    }, layout.spacing.y, {
        zIndex: 4, // Above the focus name bar and below traced lines and warnings.
        gapUnderMid: true,
        clampToCentre: true,
    });
    // With no name bar to run between, the link crosses the middle of the icons.
    styleTable.raw(`.${exclusiveLinkClass}:where(.no-name-bars *)`, `
        transform: translateY(${layout.item.iconOffsetY - layout.exclusive.offsetY}px);
    `);

    const state = getFlags().focusTreePrerequisiteLines;
    const images = resolveIcons ? await loadFocusLinkImages(gui?.prerequisiteLink.sprites, files, state) : undefined;
    registerFocusLinkStyles(styleTable, images, state);
}

interface FocusTreeBuildOptions {
    resolveIcons?: boolean;
    dependencyChanged?: boolean;
    token?: CancellationLike;
    reportSyntaxErrors?: boolean;
    onNoFocusTrees?: () => void;
}

export async function buildFocusTreePayload(loader: FocusTreeLoader, progress?: ProgressCallback, options?: FocusTreeBuildOptions): Promise<FocusTreePayload | null> {
    const resolveIcons = options?.resolveIcons !== false;
    // This build's own cancellation: set when the caller timed out, was superseded or was closed.
    const token = options?.token;
    try {
        // Per-phase timing of parsing/loading, icon resolution, and DDS->PNG conversion, logged via debug() in dev builds.
        resetIconResolveStats();
        const tStart = Date.now();

        // The cancelled callback is this build's token alone. The loader and its caches are shared
        // with every other consumer of the same files, whose sessions must keep running.
        const session = new LoaderSession(options?.dependencyChanged ?? false, () => token?.isCancellationRequested ?? false);
        const loadResult = await loader.load(session);
        const loadedLoaders = session.loadedLoaderNames();
        debug('Loader session focus tree', loadedLoaders);
        const tLoaded = Date.now();

        const focusTrees = focusTreesToDisplay(loadResult.result.focusTrees);
        if (focusTrees.length === 0) {
            options?.onNoFocusTrees?.();
            return null;
        }
        const layout = loadResult.result.layout ?? standardFocusTreeLayout;

        const styleTable = new StyleTable();
        const styleNonce = randomString(32);
        const renderedFocus: Record<string, string> = {};
        const renderedInlayWindows: Record<string, string> = {};

        const titlebars = await loadTitlebars(loadResult.result);

        await registerTreeLinkStyles(styleTable, layout, loadResult.result.gfxFiles, resolveIcons);

        const allFocuses = flatMap(focusTrees, tree => Object.values(tree.focuses));
        const focusMessage = localize('focustree.loading.rendering_focuses', 'Rendering focuses');
        if (progress && allFocuses.length > 0) {
            progress(focusMessage, 0, allFocuses.length);
        }
        let renderedFocusCount = 0;
        await mapLimit(allFocuses, renderConcurrency, async (focus) => {
            // Throwing, not returning: mapLimit keeps taking items until a callback throws, so a
            // check that only returned would leave the other workers rendering for a dead build.
            throwIfCancelled(token);
            renderedFocus[focus.id] = (await renderFocus(focus, styleTable, loadResult.result.gfxFiles, loadResult.result.overlayGfxFiles, loader.file, titlebars, layout.item, resolveIcons)).replace(/\s\s+/g, ' ');
            renderedFocusCount++;
            if (progress) {
                progress(focusMessage, renderedFocusCount, allFocuses.length);
            }
        });
        const tRendered = Date.now();

        if (progress) {
            progress(localize('focustree.loading.preparing_inlay_styles', 'Preparing inlay styles'));
        }
        await prepareInlayGfxStyles(focusTrees, styleTable);

        const allInlays = flatMap(focusTrees, tree => tree.inlayWindows);
        const inlayMessage = localize('focustree.loading.rendering_inlays', 'Rendering inlay windows');
        if (progress && allInlays.length > 0) {
            progress(inlayMessage, 0, allInlays.length);
        }
        let renderedInlayCount = 0;
        await mapLimit(allInlays, renderConcurrency, async (inlay) => {
            throwIfCancelled(token);
            renderedInlayWindows[inlay.id] = (await renderInlayWindow(inlay, styleTable, loadResult.result.gfxFiles)).replace(/\s\s+/g, ' ');
            renderedInlayCount++;
            if (progress) {
                progress(inlayMessage, renderedInlayCount, allInlays.length);
            }
        });
        const tInlay = Date.now();

        debug(`[focustree] timing: load=${tLoaded - tStart}ms focusRender=${tRendered - tLoaded}ms ` +
            `inlayRender=${tInlay - tRendered}ms | focuses=${allFocuses.length} ` +
            `indexMiss=${iconResolveStats.indexMiss} scanIters=${iconResolveStats.scanIterations} ` +
            `gfxMapParses=${iconResolveStats.gfxMapParses} ` +
            `imageDecodes=${iconResolveStats.imageDecodes} decodeTime=${iconResolveStats.imageDecodeMs}ms`);

        const toolbarFlags: ToolbarFlags = {
            hasTitlebar: titlebars.defaultImage !== undefined ||
                allFocuses.some(f => f.textIcon !== undefined && titlebars.styles[f.textIcon] !== undefined),
            hasFocusOverlay: focusTrees.some(ft => Object.values(ft.focuses).some(f => f.overlay !== undefined)),
            hasInlayWindows: focusTrees.some(ft => ft.inlayWindows.length > 0),
            // The warnings button is part of the baked-in shell, so a 0 -> 1+ transition must take
            // the full-reload path to (re)render it (mirrors the other toolbar toggles).
            hasWarnings: focusTrees.some(ft => ft.warnings.length > 0),
        };

        const shortcutGui = loadResult.result.shortcutGui;
        const renderedShortcuts: string[][] = [];
        for (const tree of focusTrees) {
            const items: string[] = [];
            for (const [index, shortcut] of (tree.shortcuts ?? []).entries()) {
                throwIfCancelled(token);
                items.push((await renderShortcut(shortcut, index, tree, shortcutGui?.item, styleTable, loadResult.result.gfxFiles, resolveIcons)).replace(/\s\s+/g, ' '));
            }
            renderedShortcuts.push(items);
        }
        const renderedShortcutToggle = await renderShortcutToggle(shortcutGui, styleTable, loadResult.result.gfxFiles);

        return {
            focusTrees,
            renderedFocus,
            renderedInlayWindows,
            gridBox: focusTreeGridBoxFor(layout),
            useConditionInFocus: getFlags().useConditionInFocus,
            xGridSize: layout.spacing.x,
            layout,
            styleTable,
            styleNonce,
            toolbarFlags,
            renderedShortcuts,
            renderedShortcutToggle,
        };
    } catch (e) {
        if (e instanceof CancelledError) {
            throw e;
        }
        if (e instanceof UserError && e.message === loadSessionCancelledMessage) {
            // This session's cancelled callback fired (LoaderSession.throwIfCancelled); its error
            // type is pinned to UserError by the loader tests, so it is mapped here instead.
            throw new CancelledError();
        }
        if (options?.reportSyntaxErrors && e instanceof HoiSyntaxError) {
            throw e;
        }
        error(e);
        return null;
    }
}

/**
 * Resolves only the styles the icon push streams into the rendered structure. The structure pass
 * renders focus, inlay and shortcut HTML with placeholders beside them, so this pass must not
 * re-render any of that HTML: it registers the same class names the full resolveIcons build mints
 * (the focus icons and their missing-icon fallback, the shortcut picture classes, the exclusive and
 * prerequisite link textures, the titlebar/overlay layers and the inlay gfx classes) without
 * building any of the markup, and returns the resulting CSS. A partial update can only get a
 * newly-minted class name onto the page through this CSS, so it carries every identity in the same
 * categories the full build does, resolved or not. Returns null when the tree is empty or malformed.
 */
export interface FocusTreeIconStyles {
    styleTable: StyleTable;
    /** Whether a picture these styles were made from is another one by now. */
    sourcesChanged: () => Promise<boolean>;
}

export async function buildFocusTreeIconStyles(
    loader: FocusTreeLoader,
    options?: { token?: CancellationLike },
): Promise<FocusTreeIconStyles | null> {
    const token = options?.token;
    try {
        const tStart = Date.now();
        resetIconResolveStats();
        // This pass starts no dependencyChanged session: the loader reparses its own document only when
        // it must, against the same caches the structure pass shares. The token is this push's
        // cancellation alone.
        const session = new LoaderSession(false, () => token?.isCancellationRequested ?? false);
        const loadResult = await loader.load(session);
        const focusTrees = focusTreesToDisplay(loadResult.result.focusTrees);
        if (focusTrees.length === 0) {
            return null;
        }
        const layout = loadResult.result.layout ?? standardFocusTreeLayout;
        const styleTable = new StyleTable();

        await registerTreeLinkStyles(styleTable, layout, loadResult.result.gfxFiles, true);

        const titlebars = await loadTitlebars(loadResult.result);
        const allFocuses = flatMap(focusTrees, tree => Object.values(tree.focuses));
        const readSources = () => readPictureSources(focusTrees, loadResult.result, titlebars);
        // Before the pictures themselves, so that one replaced meanwhile counts as changed.
        const sources = await readSources();
        await mapLimit(allFocuses, renderConcurrency, async (focus) => {
            throwIfCancelled(token);
            await registerFocusIconAndLayerStyles(focus, styleTable, loadResult.result.gfxFiles, loadResult.result.overlayGfxFiles, titlebars, true);
        });

        await prepareInlayGfxStyles(focusTrees, styleTable);

        // What renderShortcut would mint on the page's part: one picture class per shortcut for every
        // focus_button scale the item window declares, or the one fallback scale when there is none.
        const shortcutGui = loadResult.result.shortcutGui;
        const shortcutScales = shortcutGui?.item ? focusButtonScalesOf(shortcutGui.item) : [fallbackShortcutItem.icon.scale];
        for (const tree of focusTrees) {
            for (const shortcut of tree.shortcuts ?? []) {
                throwIfCancelled(token);
                const iconName = tree.focuses[shortcut.target]?.icon.find(i => i.icon)?.icon;
                const image = iconName ? await getFocusIcon(iconName, loadResult.result.gfxFiles) : await getImageByPath(defaultFocusIcon);
                for (const scale of shortcutScales) {
                    styleTable.style(shortcutIconStyleName(iconName, scale), () => shortcutIconCss(image, scale));
                }
            }
        }

        debug(`[focustree] icon style pass: load=${Date.now() - tStart}ms | focuses=${focusTrees.length} ` +
            `imageDecodes=${iconResolveStats.imageDecodes} decodeTime=${iconResolveStats.imageDecodeMs}ms`);

        return { styleTable, sourcesChanged: async () => await readSources() !== sources };
    } catch (e) {
        // Mirrors buildFocusTreePayload: a cancelled pass rethrows so the caller's guards hold, and
        // any other failure keeps whatever CSS is already on the page.
        if (e instanceof CancelledError) {
            throw e;
        }
        if (e instanceof UserError && e.message === loadSessionCancelledMessage) {
            throw new CancelledError();
        }
        error(e);
        return null;
    }
}

// Where the pictures named in the trees come from right now, one entry per sprite. It costs a look at
// each file rather than a read, so an edit can afford it.
async function readPictureSources(focusTrees: FocusTree[], result: FocusTreeLoaderResult, titlebars: Titlebars): Promise<string> {
    const focuses = focusTrees.flatMap(tree => Object.values(tree.focuses));
    const sources = (names: (string | undefined)[], gfxFiles: string[]) =>
        getSpriteSources(uniq(names.filter(name => name !== undefined)), gfxFiles);
    const inlayOptions = focusTrees.flatMap(tree => tree.inlayWindows)
        .flatMap(inlay => inlay.scriptedImages)
        .flatMap(slot => slot.gfxOptions);
    return JSON.stringify(await Promise.all([
        getTextureSource(defaultFocusIcon),
        sources(focuses.flatMap(focus => focus.icon.map(icon => icon.icon)), result.gfxFiles),
        sources(focuses.map(focus => focus.textIcon && titlebars.styles[focus.textIcon]), [nationalFocusViewGfxFile, ...result.gfxFiles]),
        sources([result.defaultTitlebarSprite], [nationalFocusViewGfxFile, ...result.gfxFiles]),
        sources(focuses.map(focus => focus.overlay), result.overlayGfxFiles),
        ...inlayOptions.map(option => sources([option.gfxName], option.gfxFile ? [option.gfxFile] : [])),
    ]));
}

/**
 * Parses the focus trees only, skipping the expensive per-focus/inlay HTML and style rendering that
 * buildFocusTreePayload does. The partial-update early-out uses this to fingerprint structure cheaply.
 * Because it shares the loader's content-hash cache, a same-tick buildFocusTreePayload reuses this parse
 * instead of re-parsing, so the fall-through path never double-parses. Returns null when empty or on error.
 */
export async function loadFocusTreesOnly(loader: FocusTreeLoader): Promise<{ focusTrees: FocusTree[]; layout: FocusTreeLayout } | null> {
    try {
        const r = await loader.load(new LoaderSession(false));
        const focusTrees = focusTreesToDisplay(r.result.focusTrees);
        return focusTrees.length ? { focusTrees, layout: r.result.layout ?? standardFocusTreeLayout } : null;
    } catch (e) {
        Logger.warn(`Focus tree structure check skipped, load failed: ${describeParseFailure(e)}`);
        return null;
    }
}

/**
 * Builds the final preview HTML from an already-computed payload. This reuses the
 * focuses/inlays rendered by buildFocusTreePayload instead of rendering them a second
 * time, halving the heavy image work on the initial load.
 */
export function buildFocusTreeHtml(payload: FocusTreePayload, webview: vscode.Webview, uri: vscode.Uri): string {
    const jsCodes: string[] = [];
    // jsonForScript, not JSON.stringify: focus ids come straight from the workspace, and one
    // containing `</script` would end the inline script and spill the rest into the document.
    jsCodes.push('window.focusTrees = ' + jsonForScript(payload.focusTrees));
    jsCodes.push('window.renderedFocus = ' + jsonForScript(payload.renderedFocus));
    jsCodes.push('window.renderedInlayWindows = ' + jsonForScript(payload.renderedInlayWindows));
    jsCodes.push('window.renderedShortcuts = ' + jsonForScript(payload.renderedShortcuts));
    jsCodes.push('window.gridBox = ' + jsonForScript(payload.gridBox));
    jsCodes.push('window.styleNonce = ' + jsonForScript(payload.styleNonce));
    jsCodes.push('window.useConditionInFocus = ' + jsonForScript(payload.useConditionInFocus));
    jsCodes.push('window.xGridSize = ' + payload.xGridSize);
    if (payload.layout.links) {
        jsCodes.push('window.focusLinkOffsets = ' + jsonForScript(payload.layout.links));
    }
    jsCodes.push('window.focusLinkTiles = ' + jsonForScript(payload.layout.prerequisiteLink));
    if (payload.layout.center) {
        jsCodes.push('window.focusTreeCenter = ' + jsonForScript(payload.layout.center));
    }
    jsCodes.push('window.continuousFocusSize = ' + jsonForScript(payload.layout.continuous));
    jsCodes.push(i18nTableAsScript());

    const baseContent = renderFocusTreeShell(payload.focusTrees, payload.styleTable, payload.toolbarFlags, payload.styleNonce, payload.renderedShortcutToggle);

    return html(
        webview,
        baseContent,
        [
            previewedFileUriScript(uri),
            ...jsCodes.map(c => ({ content: c })),
            'common.js',
            'focustree.js',
        ],
        [
            'codicon.css',
            'common.css',
            payload.styleTable,
            { nonce: payload.styleNonce },
        ],
    );
}

/** HTML shown when the file legitimately contains no focus tree. */
export function buildNoFocusTreeHtml(webview: vscode.Webview, uri: vscode.Uri): string {
    const baseContent = localize('focustree.nofocustree', 'No focus tree.');
    return html(webview, baseContent, [ previewedFileUriScript(uri) ], []);
}

/**
 * Recoverable error/timeout panel. Shows a message plus a Reload button so the user is
 * never stuck in a dead loading spinner when a render is too slow or fails.
 */
export function buildFocusTreeErrorHtml(webview: vscode.Webview, uri: vscode.Uri, e: unknown): string {
    return errorPage(webview, uri, e, localize('focustree.loading.slow_title', 'The focus tree is taking too long to render (large file or low memory).'));
}

/**
 * Renders the static page shell (dragger, content placeholders, warnings container,
 * toolbar). Focuses and inlays themselves are rendered separately into the payload and
 * injected by the webview, so this is a cheap synchronous step.
 */
function renderFocusTreeShell(focusTrees: FocusTree[], styleTable: StyleTable, toolbarFlags: ToolbarFlags, styleNonce: string, shortcutToggle: string): string {
    // Same reason as warningPanelHtml below: the shell stylesheet is the only one the webview
    // can still attach classes against after a render. See tracestyles.ts.
    registerTraceStyles(styleTable, 'focustreeplaceholder');

    // The webview attaches search classes after a render, so their styles live in the shell.
    styleTable.raw(`#focustreeplaceholder .focus.ev-hit`, `
        outline: 1px solid var(--vscode-editor-findMatchHighlightBorder, #E33);
        background: var(--vscode-editor-findMatchHighlightBackground, rgba(255, 0, 0, 0.33));
    `);
    styleTable.raw(`#focustreeplaceholder .focus.ev-hit-current`, `
        outline: 2px solid var(--vscode-editor-findMatchBorder, #E33);
        background: var(--vscode-editor-findMatchBackground, rgba(255, 0, 0, 0.5));
    `);
    styleTable.raw(`#focus-search-count`, `
        align-self: center;
        min-width: 5em;
        margin-right: 12px;
        font-size: 11px;
        color: var(--vscode-descriptionForeground);
    `);

    // Set by the webview while the continuous focus box can be dragged.
    styleTable.raw(`#continuousFocuses.continuous-editable`, `
        pointer-events: auto;
        cursor: move;
        outline: 1px dashed var(--vscode-focusBorder, #007fd4);
    `);

    // CSP-nonced <style> element the webview later fills with the resolved focus-icon background CSS.
    const progressiveIconStyles = `<style id="ft-progressive-icons" nonce="${styleNonce}"></style>`;
    const renderError = `<div id="focus-render-error" role="status" hidden class="${styleTable.style('focus-render-error', () => `
        position: fixed;
        top: ${TOOLBAR_HEIGHT + 8}px;
        right: 12px;
        max-width: min(52ch, calc(100% - 24px));
        max-height: 30vh;
        box-sizing: border-box;
        overflow: auto;
        padding: 8px;
        z-index: 8;
        white-space: pre-line;
        overflow-wrap: anywhere;
        background: var(--vscode-inputValidation-errorBackground);
        border: 1px solid var(--vscode-inputValidation-errorBorder);
        color: var(--vscode-editor-foreground);
    `)}"></div>`;
    const continuousFocusContent =
        `<div id="continuousFocuses" class="${styleTable.oneTimeStyle('continuousFocuses', () => `
            position: absolute;
            width: 770px;
            height: 380px;
            margin: 20px;
            background: rgba(128, 128, 128, 0.2);
            text-align: center;
            pointer-events: none;
        `)}">Continuous focuses</div>`;

    return (
        progressiveIconStyles +
        `<div id="dragger" class="${styleTable.oneTimeStyle('dragger', () => `
            width: 100vw;
            height: 100vh;
            position: fixed;
            left:0;
            top:0;
        `)}"></div>` +
        `<div id="focustreecontent" class="${styleTable.oneTimeStyle('focustreecontent', () => `top:${TOOLBAR_HEIGHT}px;left:-20px;position:relative`)}">
            <div id="focustreeplaceholder"></div>
            <div id="inlaywindowplaceholder"></div>
            ${continuousFocusContent}
        </div>` +
        warningPanelHtml(styleTable) +
        renderError +
        renderShortcutOverlay(styleTable, shortcutToggle) +
        renderToolBar(focusTrees, styleTable, toolbarFlags)
    );
}

interface ToolbarFlags {
    hasTitlebar: boolean;
    hasFocusOverlay: boolean;
    hasInlayWindows: boolean;
    hasWarnings: boolean;
}

function renderToolBar(focusTrees: FocusTree[], styleTable: StyleTable, flags: ToolbarFlags): string {
    const focuses = focusTrees.length <= 1 ? '' : `
        <label for="focuses" class="${styleTable.style('focusesLabel', () => `margin-right:5px`)}">${localize('focustree.focustree', 'Focus tree: ')}</label>
        <div class="select-container ${styleTable.style('marginRight10', () => `margin-right:10px`)}">
            <select id="focuses" class="select multiple-select" tabindex="0" role="combobox">
                ${focusTrees.map((focus, i) => `<option value="${i}">${htmlEscape(focus.id)}</option>`).join('')}
            </select>
        </div>`;

    const searchbox = searchHtml(
        styleTable.style('searchboxLabel', () => `margin-right:5px`),
        "focus",
        localize('focustree.search', 'Search: '),
        styleTable.style('searchbox', () => `margin-right:10px; flex-shrink:1; min-width:6em;`),
    );

    const nameBars = !flags.hasTitlebar ? '' : `
        <div class="${styleTable.style('nameBarsContainer', () => `margin-right:10px; display:flex; align-items:center;`)}">
            <label for="show-name-bars">${localize('focustree.namebars', 'Name bars')}</label>
            <input
                id="show-name-bars"
                type="checkbox"
            />
        </div>`;

    const focusOverlays = !flags.hasFocusOverlay ? '' : `
        <div class="${styleTable.style('focusOverlaysContainer', () => `margin-right:10px; display:flex; align-items:center;`)}">
            <label for="show-focus-overlays">${localize('focustree.focusoverlays', 'Focus overlays')}</label>
            <input
                id="show-focus-overlays"
                type="checkbox"
            />
        </div>`;

    const inlayWindowsToggle = !flags.hasInlayWindows ? '' : `
        <div id="show-inlay-windows-container" class="${styleTable.style('inlayWindowsContainer', () => `margin-right:10px; display:flex; align-items:center;`)}">
            <label for="show-inlay-windows">${localize('focustree.inlaywindows', 'Inlay windows')}</label>
            <input
                id="show-inlay-windows"
                type="checkbox"
            />
        </div>`;

    const inlayWindows = !flags.hasInlayWindows ? '' : `
        <div id="inlay-window-container">
            <label for="inlay-windows" class="${styleTable.style('inlayWindowsLabel', () => `margin-right:5px`)}">${localize('focustree.inlaywindow', 'Inlay window: ')}</label>
            <div class="select-container ${styleTable.style('marginRight10', () => `margin-right:10px`)}">
                <select id="inlay-windows" class="select multiple-select" tabindex="0" role="combobox"></select>
            </div>
        </div>`;

    const allowbranch = shrinkingDropdownHtml(styleTable, 'allowbranch-container', 'allowbranch', localize('focustree.allowbranch', 'Allow branch: '));

    // A condition can be a whole block of triggers, so these two boxes are also capped.
    const conditionSelectClass = styleTable.style('conditionSelect', () => `max-width:400px;`);
    const conditions = shrinkingDropdownHtml(styleTable, 'condition-container', 'conditions', localize('focustree.focusconditions', 'Focus conditions: '), { selectClass: conditionSelectClass });
    const inlayConditions = shrinkingDropdownHtml(styleTable, 'inlay-condition-container', 'inlay-conditions', localize('focustree.inlayconditions', 'Inlay conditions: '), { selectClass: conditionSelectClass });

    // The warning buttons stay in place, disabled while no tree has a warning.
    const hasNoWarnings = focusTrees.every(ft => ft.warnings.length === 0);
    const warningsButton = iconButtonHtml('showWarnings', localize, { domId: 'show-warnings', on: false, disabled: hasNoWarnings });
    const warningMarkersButton = iconButtonHtml('warningMarkers', localize, { domId: 'toggle-warning-markers', on: true, disabled: hasNoWarnings });
    const resetCheckboxesButton = iconButtonHtml('resetCheckboxes', localize, { domId: 'reset-focus-checkboxes' });
    const editContinuousButton = iconButtonHtml('editContinuous', localize, { domId: 'edit-continuous-focus' });
    const copyWarningsButton = iconButtonHtml('copyWarnings', localize, { domId: 'copy-warnings', disabled: hasNoWarnings });
    const openIconCatalogButton = iconButtonHtml('openIconCatalog', localize, { domId: 'open-icon-catalog' });

    const traceStatus = traceStatusHtml(styleTable, localize);

    return toolbarWrapper(styleTable, () => `${searchbox}
            ${getFlags().useConditionInFocus ? conditions + inlayConditions : allowbranch}
            ${focuses}
            ${nameBars}
            ${focusOverlays}
            ${inlayWindowsToggle}
            ${inlayWindows}
            ${actionGroupHtml({
                resetCheckboxes: resetCheckboxesButton,
                showWarnings: warningsButton,
                warningMarkers: warningMarkersButton,
                editContinuous: editContinuousButton,
                copyWarnings: copyWarningsButton,
                openIconCatalog: openIconCatalogButton,
                clearTrace: traceStatus,
            })}`);
}

function getInlayGfxStyleKey(gfxName: string, gfxFile: string | undefined) {
    return 'inlay-gfx-' + normalizeForStyle((gfxFile ?? 'missing') + '-' + gfxName);
}

async function prepareInlayGfxStyles(focusTrees: FocusTree[], styleTable: StyleTable): Promise<void> {
    const processed = new Set<string>();
    for (const focusTree of focusTrees) {
        for (const inlay of focusTree.inlayWindows) {
            for (const slot of inlay.scriptedImages) {
                for (const option of slot.gfxOptions) {
                    const key = getInlayGfxStyleKey(option.gfxName, option.gfxFile);
                    if (processed.has(key)) {
                        continue;
                    }
                    processed.add(key);

                    if (!option.gfxFile) {
                        styleTable.style(key, () => `
                            width: 96px;
                            height: 96px;
                            background: rgba(127, 127, 127, 0.35);
                            border: 1px dashed var(--vscode-panel-border);
                        `);
                        continue;
                    }

                    const sprite = await getSpriteByGfxName(option.gfxName, option.gfxFile);
                    const frame = sprite?.frame(0);
                    if (!frame) {
                        styleTable.style(key, () => `
                            width: 96px;
                            height: 96px;
                            background: rgba(127, 127, 127, 0.35);
                            border: 1px dashed var(--vscode-panel-border);
                        `);
                        continue;
                    }

                    spriteIconStyle(styleTable, 'inlay-gfx-', (option.gfxFile ?? 'missing') + '-' + option.gfxName, frame, {
                        width: Math.min(frame.width, 144),
                        height: Math.min(frame.height, 144),
                    });
                }
            }
        }
    }
}

async function renderInlayWindow(inlay: FocusTree["inlayWindows"][number], styleTable: StyleTable, gfxFiles: string[]): Promise<string> {
    if (!inlay.guiWindow) {
        return '';
    }

    const parentInfo: ParentInfo = {
        size: {
            width: 1920,
            height: 1080,
        },
        orientation: 'upper_left',
    };

    // The tree's inlay_window position is where the window's top-left goes. Left in place, a root
    // orientation such as lower_left would anchor the window to the corner of the parent above.
    const content = await renderContainerWindow(
        {
            ...inlay.guiWindow,
            position: { x: toNumberLike(0), y: toNumberLike(0) },
            orientation: toStringAsSymbolIgnoreCase('upper_left'),
        },
        parentInfo,
        {
            styleTable,
            enableNavigator: true,
            classNames: 'focus-inlay-window navigator',
            getSprite: (sprite) => getSpriteByGfxName(sprite, gfxFiles),
            onRenderChild: async (type, child, parent) => renderInlayOverrideChild(type, child, parent, inlay, styleTable, gfxFiles),
        }
    );

    // The position is the element's own, not in the class: moving the window in the focus file then
    // needs no new CSS on the page, and two windows of a tree can sit in two places.
    return `<div class="${styleTable.style('focus-inlay-window-root', () => `
        position: absolute;
        z-index: 5;
    `)}" style="left: ${inlay.position.x}px; top: ${inlay.position.y}px;" start="${inlay.token?.start}" end="${inlay.token?.end}" file="${escapeAttr(inlay.file)}">${content}</div>`;
}

async function renderInlayOverrideChild<T extends keyof RenderChildTypeMap>(
    type: T,
    child: RenderChildTypeMap[T],
    parentInfo: ParentInfo,
    inlay: FocusTree["inlayWindows"][number],
    styleTable: StyleTable,
    gfxFiles: string[],
): Promise<string | undefined> {
    if ((type !== 'icon' && type !== 'button') || !child.name) {
        return undefined;
    }

    const slot = inlay.scriptedImages.find(scriptedImage => scriptedImage.id === child.name);
    if (!slot) {
        return undefined;
    }

    const spriteOption = slot.gfxOptions.find(option => option.gfxFile) ?? slot.gfxOptions[0];
    if (!spriteOption) {
        return undefined;
    }

    const sprite = spriteOption.gfxFile ? await getSpriteByGfxName(spriteOption.gfxName, spriteOption.gfxFile) : await getSpriteByGfxName(spriteOption.gfxName, gfxFiles);
    if (!sprite) {
        return undefined;
    }

    const iconLikeChild = child as HOIPartial<IconType & ButtonType>;
    let [x, y] = calculateBBox(iconLikeChild, parentInfo);
    if (iconLikeChild.centerposition) {
        x -= sprite.width / 2;
        y -= sprite.height / 2;
    }

    const scale = iconLikeChild.scale ?? 1;
    const gfxClassPlaceholder = `{{inlay_slot_class:${encodeURIComponent(slot.id)}}}`;
    // The image comes only from the placeholder, which the webview swaps for the option whose
    // condition is met. A background of this first option here would sit later in the stylesheet
    // and win over whichever option was chosen; the sprite only sizes the slot.
    const spriteHtml = `<div class="${gfxClassPlaceholder} ${styleTable.style('positionAbsolute', () => `position: absolute;`)} ${styleTable.oneTimeStyle('inlay-gui-slot-image', () => `
        left: 0px;
        top: 0px;
        width: ${sprite.width * scale}px;
        height: ${sprite.height * scale}px;
    `)}"></div>`;
    const textHtml = type === 'button' ? await renderInstantTextBox({
        ...iconLikeChild,
        position: { x: toNumberLike(0), y: toNumberLike(0) },
        bordersize: { x: toNumberLike(0), y: toNumberLike(0) },
        maxheight: toNumberLike(sprite.height * scale),
        maxwidth: toNumberLike(sprite.width * scale),
        font: iconLikeChild.buttonfont,
        text: iconLikeChild.buttontext ?? iconLikeChild.text,
        format: toStringAsSymbolIgnoreCase('center'),
        vertical_alignment: 'center',
        orientation: toStringAsSymbolIgnoreCase('upper_left')
    }, parentInfo, { styleTable }) : '';

    return `<div
        start="${child._token?.start}"
        end="${child._token?.end}"
        class="navigator ${styleTable.style('positionAbsolute', () => `position: absolute;`)} ${styleTable.oneTimeStyle('inlay-gui-slot', () => `
            left: ${x}px;
            top: ${y}px;
            width: ${sprite.width * scale}px;
            height: ${sprite.height * scale}px;
        `)}">
            ${spriteHtml}
            ${textHtml}
        </div>`;
}

// The shortcut buttons, in the game's lower left corner. Always rendered, so a tree gaining or
// losing its shortcuts needs no shell reload; the webview fills the list per tree and hides the
// whole overlay on a tree that has none. Fixed rather than inside the canvas, so zoom leaves it be.
function renderShortcutOverlay(styleTable: StyleTable, toggle: string): string {
    styleTable.raw('#shortcut-overlay', `
        position: fixed;
        left: 12px;
        bottom: 12px;
        z-index: var(--ev-layer-toolbar, 3);
        flex-direction: column;
        align-items: flex-start;
        user-select: none;
    `);
    styleTable.raw('#shortcut-list', `
        display: flex;
        flex-direction: column-reverse;
        max-height: calc(100vh - 110px);
        overflow-y: auto;
    `);
    styleTable.raw('#shortcut-overlay.collapsed #shortcut-list', `display: none;`);
    styleTable.raw('#shortcut-toggle', `
        position: relative;
        padding: 0;
        margin-top: 2px;
        border: none;
        background: none;
        cursor: pointer;
    `);
    styleTable.raw('#shortcut-overlay.collapsed #shortcut-toggle > *', `transform: scaleX(-1);`);
    const title = escapeAttr(localize('focustree.shortcuts.toggle', 'Show or hide the shortcuts'));
    return `
    <div id="shortcut-overlay" style="display:none">
        <div id="shortcut-list"></div>
        <button id="shortcut-toggle" title="${title}" aria-label="${title}" aria-expanded="true">${toggle}</button>
    </div>`;
}

// The vanilla focus_tree_shortcut_item, for a workspace where no nationalfocusview.gui declares one.
const fallbackShortcutItem = {
    size: { width: 190, height: 72 },
    icon: { x: 37, y: 37, scale: 0.6 },
    name: { x: 63, y: 6, width: 112, height: 60, fontSize: 14 },
};

// The class name and CSS of a shortcut's picture class, shared between renderShortcut and
// buildFocusTreeIconStyles so both mint the same rule for the same (icon, scale). The scale rides
// in the name because it comes from the gui's focus_button, which the icon-only pass never renders.
function shortcutIconStyleName(iconName: string | undefined, scale: number): string {
    return `shortcut-icon-${normalizeForStyle(iconName ?? '-empty')}-${Math.round(scale * 100)}`;
}

function shortcutIconCss(image: Image | undefined, scale: number): string {
    return image ? `
            width: ${image.width * scale}px;
            height: ${image.height * scale}px;
            background-color: transparent;
            background-image: url(${image.uri});
            background-size: ${image.width * scale}px ${image.height * scale}px;
        ` : `
            width: ${94 * scale}px;
            height: ${86 * scale}px;
            background: rgba(127, 127, 127, 0.35);
        `;
}

// The scale of every focus_button child of the shortcut item window, in render order (the order only
// shapes the CSS, and distinct scales stay distinct class names regardless). Mirrors the traversal
// renderShortcut reaches them through: containers recurse (renderContainerWindowChildren), the three
// button kinds match like renderShortcut's onRenderChild, and grid boxes yield nothing because
// renderGridBox there is handed no items.
function focusButtonScalesOf(item: HOIPartial<ContainerWindowType>): number[] {
    const scales: number[] = [];
    const walk = (window: HOIPartial<ContainerWindowType>): void => {
        for (const button of [...window.buttontype, ...window.checkboxtype, ...window.guibuttontype]) {
            if (button.name === 'focus_button') {
                scales.push(button.scale ?? 1);
            }
        }
        for (const child of [...window.containerwindowtype, ...window.windowtype]) {
            walk(child);
        }
    };
    walk(item);
    return scales;
}

// One shortcut as the game draws it: the item window from nationalfocusview.gui, with the
// localised shortcut name in its `name` textbox and the target focus's icon in its `focus_button`.
async function renderShortcut(
    shortcut: FocusTreeShortcut,
    index: number,
    tree: FocusTree,
    item: FocusShortcutGui['item'],
    styleTable: StyleTable,
    gfxFiles: string[],
    resolveIcons: boolean,
): Promise<string> {
    const label = await localiseShortcutName(shortcut.name);
    const iconName = tree.focuses[shortcut.target]?.icon.find(i => i.icon)?.icon;
    const image = !resolveIcons ? undefined : iconName ? await getFocusIcon(iconName, gfxFiles) : await getImageByPath(defaultFocusIcon);

    // The picture sits in a class named after the icon, like the focus icons: the structure pass
    // writes a placeholder under that name and the icon pass pushes the real one over it, so its size
    // lives there too. Centring by transform keeps the position independent of that size.
    const icon = (x: number, y: number, scale: number, centered: boolean) => {
        const pictureClass = styleTable.style(shortcutIconStyleName(iconName, scale), () => shortcutIconCss(image, scale));
        return `<div class="${pictureClass} ${styleTable.oneTimeStyle('shortcut-icon', () => `
            position: absolute;
            left: ${x}px;
            top: ${y}px;
            ${centered ? 'transform: translate(-50%, -50%);' : ''}
            pointer-events: none;
        `)}"></div>`;
    };
    let width: number;
    let height: number;
    // Its own box rather than the shared textbox renderer: that one centres a single line by its
    // line height, and a shortcut name wraps. The box takes the height the button has left above and
    // below it as well, so that a name of four or five lines is not cut.
    const text = (x: number, y: number, boxWidth: number, boxHeight: number, fontSize: number) => {
        const free = Math.max(0, Math.min(y, height - y - boxHeight));
        return `<div class="${styleTable.oneTimeStyle('shortcut-name', () => `
            position: absolute;
            left: ${x}px;
            top: ${y - free}px;
            width: ${boxWidth}px;
            height: ${boxHeight + 2 * free}px;
            font-size: ${fontSize}px;
        `)} ${styleTable.style('shortcut-name-common', () => `
            display: flex;
            align-items: center;
            justify-content: center;
            text-align: center;
            line-height: 1.05;
            overflow: hidden;
            overflow-wrap: anywhere;
            pointer-events: none;
        `)}">${escapeAttr(label)}</div>`;
    };

    let content: string;
    let hasArt = false;
    if (item) {
        const parentInfo: ParentInfo = { size: { width: 1920, height: 1080 }, orientation: 'upper_left' };
        [, , width, height] = calculateBBox(item, parentInfo);
        const background = item.background;
        const backgroundSprite = background?.spritetype ?? background?.quadtexturesprite;
        content = await renderContainerWindow(item, parentInfo, {
            styleTable,
            ignorePosition: true,
            // Resolved on both passes, as the inlay windows are: the icon pass only pushes CSS, so
            // markup the structure pass left out would never appear.
            getSprite: async (sprite, callerType, callerName) => {
                const art = await getSpriteByGfxName(sprite, gfxFiles);
                const behindLabel = callerType === 'bg'
                    ? sprite === backgroundSprite && callerName === background?.name
                    : callerName?.toLowerCase() === 'shortcut_button';
                hasArt ||= behindLabel && art !== undefined;
                return art;
            },
            onRenderChild: async (type, child, childParent) => {
                if (type === 'button' && child.name === 'focus_button') {
                    const button = child as HOIPartial<ButtonType>;
                    const [x, y] = calculateBBox({ ...button, size: undefined }, childParent);
                    return icon(x, y, button.scale ?? 1, !!button.centerposition);
                }
                if (type === 'instanttextbox' && child.name === 'name') {
                    const textbox = child as HOIPartial<InstantTextBoxType>;
                    const [x, y, w, h] = calculateBBox({ ...textbox, size: { width: textbox.maxwidth, height: textbox.maxheight } }, childParent);
                    const fontMatch = /\d+/.exec((textbox.font ?? '').replace('hoi4', ''));
                    return text(x, y, w, h, Math.ceil(parseInt(fontMatch?.[0] ?? '16') * 0.7));
                }
                return undefined;
            },
        });
    } else {
        const fallback = fallbackShortcutItem;
        ({ width, height } = fallback.size);
        content = icon(fallback.icon.x, fallback.icon.y, fallback.icon.scale, true) +
            text(fallback.name.x, fallback.name.y, fallback.name.width, fallback.name.height, fallback.name.fontSize);
    }

    // White on the game's button art. With none behind it, the label follows the theme on a plain
    // box, since the panel lies over the focuses.
    const artClass = !hasArt ? '' : styleTable.style('shortcut-item-art', () => `
        color: white;
        text-shadow: 0 0 3px black, 0px 0px 5px black;
    `);
    const plainBox = hasArt ? '' : `<div class="${styleTable.style('shortcut-item-plain', () => `
        position: absolute;
        inset: 0;
        box-sizing: border-box;
        border: 1px solid var(--vscode-panel-border);
        border-radius: 4px;
        background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
    `)}"></div>`;

    return `<div data-shortcut-index="${index}" title="${escapeAttr(shortcut.target)}" class="${styleTable.oneTimeStyle('shortcut-item', () => `
        position: relative;
        flex: none;
        width: ${width}px;
        height: ${height}px;
        cursor: pointer;
    `)} ${artClass}">${plainBox}${content}</div>`;
}

// The button that folds the shortcuts away: toggle_shortcuts from nationalfocusview.gui, or a
// chevron when there is none. Its arrow points left, and the webview mirrors it while folded.
async function renderShortcutToggle(gui: FocusShortcutGui | undefined, styleTable: StyleTable, gfxFiles: string[]): Promise<string> {
    const spriteName = gui?.toggle?.quadtexturesprite ?? gui?.toggle?.spritetype;
    const sprite = spriteName ? await getSpriteByGfxName(spriteName, gfxFiles) : undefined;
    if (!sprite) {
        return `<i class="${iconClassOf('shortcutToggle')}"></i>`;
    }
    return `<div class="${styleTable.oneTimeStyle('shortcut-toggle-sprite', () => `
        position: relative;
        width: ${sprite.width}px;
        height: ${sprite.height}px;
    `)}">${renderSprite({ x: 0, y: 0 }, sprite, sprite, 0, 1, { styleTable })}</div>`;
}

// The name as the game shows it on the shortcut button, or the raw key when there is no
// localisation index or no entry for it.
async function localiseShortcutName(name: string): Promise<string> {
    if (!getFlags().localisationIndex) {
        return name;
    }
    return (await getLocalisedTextQuick(name)) || name;
}

async function renderFocus(
    focus: Focus,
    styleTable: StyleTable,
    gfxFiles: string[],
    overlayGfxFiles: string[],
    file: string,
    titlebars: Titlebars,
    item: FocusItemLayout,
    resolveIcons: boolean = true,
): Promise<string> {
    const { titlebarClass, overlayClass, titlebarObject, overlayObject } =
        await registerFocusIconAndLayerStyles(focus, styleTable, gfxFiles, overlayGfxFiles, titlebars, resolveIcons);

    let textContent = `<span class="focus-id">${htmlEscape(focus.id)}</span>`;
    let tooltipName = '';
    if (getFlags().localisationIndex) {
        let key = focus.id;
        let name = await getLocalisedTextQuick(key);
        if ((!name || name === key) && focus.text) {
            key = focus.text;
            name = await getLocalisedTextQuick(key);
        }
        if (name && name !== key) {
            textContent += `<br/><span class="focus-name">${escapeAttr(name)}</span>`;
            tooltipName = `\n${escapeAttr(name)}`;
        }
    }
    const textClass = registerFocusTextStyles(styleTable, item);

    return `<div
    class="
        navigator
        ${styleTable.style('focus-common', () => `
            position: relative;
            width: 100%;
            height: 100%;
            text-align: center;
            cursor: pointer;
        `)}
    "
    start="${focus.token?.start}"
    end="${focus.token?.end}"
    ${file === focus.file ? '' : `file="${escapeAttr(focus.file)}"`}
    title="${escapeAttr(focus.id)}${tooltipName}\n({{position}})\n${escapeAttr(localize('focustree.tracehint', 'Shift+click: show only this focus\'s prerequisite lines'))}">
        <div
        class="{{iconClass}} ${styleTable.style('focus-icon-layer', () => `
            position: absolute;
            inset: 0;
            background-position-x: ${item.iconOffsetX === 0 ? 'center' : withOffset('50%', item.iconOffsetX)};
            background-position-y: ${withOffset('50%', item.iconOffsetY)};
            background-repeat: no-repeat;
            z-index: 1;
            pointer-events: none;
        `)}"></div>
        <div
        class="focus-titlebar-layer ${titlebarClass} ${styleTable.style('focus-titlebar-layer', () => `
            position: absolute;
            left: ${withOffset('50%', item.titlebarOffsetX)};
            top: ${item.titlebarTop}px;
            transform: translateX(-50%);
            background-repeat: no-repeat;
            pointer-events: none;
            z-index: 0;
        `)}"
        data-has-titlebar="${titlebarObject ? 'true' : 'false'}"></div>
        <div
        class="focus-overlay-layer ${overlayClass} ${styleTable.style('focus-overlay-layer', () => `
            position: absolute;
            left: 50%;
            top: 50%;
            transform: translate(${withOffset('-50%', item.overlayOffsetX)}, ${withOffset('-50%', item.overlayOffsetY)});
            background-repeat: no-repeat;
            pointer-events: none;
            z-index: 2;
        `)}"
        data-has-focus-overlay="${overlayObject ? 'true' : 'false'}"></div>
        <div class="focus-checkbox ${styleTable.style('focus-checkbox', () => `position: absolute; top: 1px; z-index: 3;`)}">
            <input id="checkbox-${normalizeForStyle(focus.id)}" type="checkbox"/>
        </div>
        <span class="grid-name ${textClass}"><span class="focus-label">${textContent}</span></span>
    </div>`;
}

// The name's styles. On a shown bar it is boxed to the game's name box, centred, and cut after the
// two lines the bar holds; without one it is text under the icon, wrapped by .grid-name in common.css.
function registerFocusTextStyles(styleTable: StyleTable, item: FocusItemLayout): string {
    const textClass = styleTable.style('focus-span', () => `
        position: relative;
        z-index: 3;
        margin: 10px -400px;
        margin-top: ${item.textTop}px;${item.textOffsetX === 0 ? '' : `
        left: ${item.textOffsetX}px;`}
        text-align: center;
        display: inline-block;
    `);
    const onBar = `.focus-titlebar-layer[data-has-titlebar="true"] ~ .${textClass}:where(:not(.no-name-bars *))`;
    // textTop + 13 is the middle of the game's name box, and two 16px lines are centred on it.
    styleTable.raw(onBar, `
        position: absolute;
        top: ${item.textTop - 3}px;
        left: ${withOffset('50%', item.textOffsetX)};
        transform: translateX(-50%);
        margin: 0;
        width: ${item.nameWidth}px;
        max-width: none;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        line-height: 16px;
        color: white;
        text-shadow: 0 0 3px black;
    `);
    styleTable.raw(`${onBar} .focus-label`, `
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        overflow: hidden;
        overflow-wrap: anywhere;
        min-width: 0;
    `);
    // The bar clamps the label as a whole, so the id and the name go back to running text.
    styleTable.raw(`${onBar} .focus-name, ${onBar} .focus-id`, `
        display: inline;
    `);
    // The game shows the name alone; the id stays in the tooltip.
    styleTable.raw(`${onBar} .focus-id:has(~ .focus-name), ${onBar} .focus-id ~ br`, `
        display: none;
    `);
    return textClass;
}

interface Titlebars {
    // Style name to sprite name, from the titlebar styles file.
    styles: Record<string, string>;
    // The bar of every focus without one of its own, resolved once per pass.
    defaultImage: Image | undefined;
}

async function loadTitlebars(result: { defaultTitlebarSprite?: string; gfxFiles: string[] }): Promise<Titlebars> {
    return {
        styles: await loadFocusTitlebarStyles(),
        defaultImage: await getDefaultTitlebarImage(result.defaultTitlebarSprite, result.gfxFiles),
    };
}

/**
 * Registers the styleTable classes of one focus's icons and titlebar/overlay layers, shared by
 * renderFocus (the payload build) and buildFocusTreeIconStyles (the icon-only pass), so both mint
 * the same class names and CSS for the same focus whatever each pass renders. Returns the resolved
 * images and the two layer class names renderFocus's markup needs.
 */
async function registerFocusIconAndLayerStyles(
    focus: Focus,
    styleTable: StyleTable,
    gfxFiles: string[],
    overlayGfxFiles: string[],
    titlebars: Titlebars,
    resolveIcons: boolean,
): Promise<{ titlebarClass: string; overlayClass: string; titlebarObject: Image | undefined; overlayObject: Image | undefined }> {
    // Skips the expensive per-texture DDS->PNG conversions in the structure-only pass and registers a neutral placeholder.
    for (const focusIcon of focus.icon) {
        const iconName = focusIcon.icon;
        const iconObject = resolveIcons && iconName ? await getFocusIcon(iconName, gfxFiles) : null;
        styleTable.style('focus-icon-' + normalizeForStyle(iconName ?? '-empty'), () =>
            iconObject
                ? `background-image: url(${iconObject.uri}); background-size: ${iconObject.width}px; background-color: transparent;`
                : resolveIcons
                    ? `background: grey; background-size: 0px;`
                    : `background-color: rgba(127, 127, 127, 0.25); background-size: 0px;`
        );
    }

    styleTable.style('focus-icon-' + normalizeForStyle('-empty'), () => 'background: grey;');

    const ownImage = await getFocusTitlebarImage(focus.textIcon, titlebars.styles, gfxFiles);
    const titlebarObject = ownImage ?? titlebars.defaultImage;
    // `display` is stated both ways: a pushed rule only adds to the one already on the page.
    const titlebarClass = styleTable.style('focus-titlebar-' + normalizeForStyle((ownImage && focus.textIcon) || '-empty'), () =>
        titlebarObject ? `
            display: block;
            background-image: url(${titlebarObject.uri});
            width: ${titlebarObject.width}px;
            height: ${titlebarObject.height}px;
            background-size: ${titlebarObject.width}px ${titlebarObject.height}px;
        ` : `
            display: none;
        `
    );
    const overlayObject = await getFocusOverlayImage(focus.overlay, overlayGfxFiles);
    const overlayClass = styleTable.style('focus-overlay-' + normalizeForStyle(focus.overlay ?? '-empty'), () =>
        overlayObject ? `
            background-image: url(${overlayObject.uri});
            width: ${overlayObject.width}px;
            height: ${overlayObject.height}px;
            background-size: ${overlayObject.width}px ${overlayObject.height}px;
            display: block;
        ` : `
            display: none;
        `
    );

    return { titlebarClass, overlayClass, titlebarObject, overlayObject };
}

// `base` moved by `offset` pixels, written the way the standard layout always has been.
function withOffset(base: string, offset: number): string {
    return offset === 0 ? base : `calc(${base} ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`;
}

async function getFocusIcon(name: string, gfxFiles: string[]): Promise<Image | undefined> {
    const sprite = await getSpriteByGfxName(name, gfxFiles);
    if (sprite !== undefined) {
        return sprite.image;
    }

    return await getImageByPath(defaultFocusIcon);
}
