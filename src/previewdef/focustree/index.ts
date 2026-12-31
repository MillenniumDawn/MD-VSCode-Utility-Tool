import type * as vscode from 'vscode';
import { host } from '../../util/host';
import { Commands } from '../../constants';
import { buildFocusTreeHtml, buildNoFocusTreeHtml, buildFocusTreeErrorHtml, buildFocusTreePayload, buildFocusTreeIconStyles, loadFocusTreesOnly, FocusTreePayload } from './contentbuilder';
import { UpdateablePreviewBase, LoaderRender, LoaderRenderResult, RenderContentOptions } from '../updateablepreview';
import { definePreview } from '../definition';
import { FocusTreeLoader } from './loader';
import { FocusTree } from './schema';
import { copyTreeWarnings } from './warningreport';
import { getRelativePathInWorkspace, getDocumentByUri, getConfiguration } from '../../util/vsccommon';
import { localize } from '../../util/i18n';
import { errorPage, loadingShellHtml } from '../../util/html';
import { withTimeout, TimeoutError, CancelledError, CancellationLike, throwIfCancelled } from '../../util/common';
import { HoiSyntaxError } from '../../hoiformat/hoiparser';
import { error } from '../../util/debug';
import { getFlags } from '../../util/featureflags';
import { FocusTreeLayout, focusTreeGridBoxFor } from './layout';
import { StyleTable } from '../../util/styletable';
import { computeContinuousFocusEdit } from './continuousedit';
import { computeStructuralFingerprint, computeIconSourceFingerprint, computeTreeStructuralFingerprint, computeTreeIconFingerprint } from './fingerprint';

// A render taking longer than this is treated as stuck. The underlying load keeps running
// in the background, but the user gets a recoverable panel instead of an endless spinner.
const focusTreeRenderTimeout = 60 * 1000;

// Cancellation for one buildFocusTreePayload call. `cancel()` is the build's own withTimeout
// giving up (the wrapper rejects but the build runs on); the poll is read at every render check
// and also covers the preview being disposed and a newer render or icon generation superseding
// the build. It touches nothing shared: the loader, the image decoder and the caches keep serving
// every other consumer while this build stops starting more of its own work.
class BuildToken implements CancellationLike {
    private cancelled = false;
    public constructor(private readonly obsolete: () => boolean) {}
    public get isCancellationRequested(): boolean {
        return this.cancelled || this.obsolete();
    }
    public cancel(): void {
        this.cancelled = true;
    }
}

// The shared in-place update machinery (the render fingerprint skip, the post-versus-assign
// decision, the loaded-page capability tracking and the hidden-panel html flush) lives in
// UpdateablePreviewBase; this preview supplies the render and the two things that are its own:
// a two-phase render (cheap structure first, expensive icons streamed in after) and a toolbar
// baked into the shell. Those map onto the base's sideFingerprint and shellFingerprint.
class FocusTreePreview extends UpdateablePreviewBase {
    private focusTreeLoader: FocusTreeLoader;
    private content: string | undefined;
    // Cheap object-level fingerprints of the last rendered trees, computed from the parsed FocusTree[]
    // before any HTML/style work. They drive the pre-render early-out; kept in lockstep with the
    // base's render fingerprint (seeded/reset at exactly the same points).
    private lastTreeStructural: string | undefined = undefined;
    private lastTreeIcon: string | undefined = undefined;
    // The fingerprints of the render currently being applied. Committed only once the base reports
    // it applied, mirroring the base's own rule that bookkeeping does not advance when the apply
    // throws -- otherwise a failed html assign would leave the early-out skipping every retry.
    private pendingTreeFingerprints: { structural: string; icon: string } | undefined = undefined;
    // The trees the current render has already fingerprinted, so the early-out check and the render
    // result do not each serialise every tree. Cleared per render: the fingerprint folds in live
    // config, so it must not survive to the next one.
    private fingerprintedTrees: { trees: FocusTree[]; fingerprints: { structural: string; icon: string } } | undefined = undefined;
    // The structure payload of the last render, kept so an icon push rides together with the CSS that
    // page's structure minted: an in-place update posts markup data only, so its newly-minted class
    // names (icon identities, inlay slot geometry) reach the live page only through this pushed CSS.
    // Cleared when the preview shows a page that has no icon channel (error / no tree).
    private lastStructurePayload: FocusTreePayload | undefined = undefined;
    private renderError: string | undefined;
    // Bug #36: the most recent real-icon CSS pushed to the webview, re-posted when the webview is
    // reloaded (hide->show tears it down) or the panel becomes visible again. Tagged with the
    // generation it belongs to so a cache from a superseded load is never re-pushed.
    private lastPushedIconCss: string | undefined = undefined;
    private lastPushedIconGeneration = -1;
    // Generation token: each full (re)load bumps it so a slow background icon push from an earlier
    // load is dropped instead of overwriting a newer render.
    private iconRenderGeneration = 0;
    // Counts renders. A build abandoned by its timeout keeps running in the background, and this is
    // what its token polls to see that a newer render has superseded it.
    private renderEpoch = 0;
    // Counts dependency changes. A dependency .gfx edit can swap a sprite's texturefile without
    // changing the structure or the icon identity (same GFX name -> same icon key), so neither
    // fingerprint would move; folding this into the side fingerprint is what forces the (expensive)
    // icon re-resolution in that case.
    private dependencyEpoch = 0;
    // Asks whether the pictures of the last icon pass are still the ones to show.
    private iconSourcesChanged: (() => Promise<boolean>) | undefined = undefined;
    // Resolves when the webview signals it has rendered the structure and can accept icon CSS.
    private webviewReady: Promise<void> = Promise.resolve();
    private signalWebviewReady: () => void = () => {};

    // useConditionInFocus changes what the schema reads and what the tree draws; sharedFocusIndex
    // changes whether shared focuses resolve; inlayWindowGfxRoots changes which .gfx files the inlay
    // windows scan; focusOverlayGfxFiles changes where focus overlays are looked up; gfxIndex changes which icons resolve; localisationIndex and previewLocalisation
    // change every label. inlayWindowGfxRoots had no listener at all, so fixing a missing inlay
    // sprite did nothing until the file was edited or the preview reopened. focusTreeLayout decides the
    // page's grid and the focus markup, focusTreePrerequisiteLines the frames the lines are drawn from.
    protected override get reloadOnConfigurationChange(): readonly string[] {
        return [
            'useConditionInFocus',
            'focusTreeLayout',
            'focusTreePrerequisiteLines',
            'sharedFocusIndex',
            'inlayWindowGfxRoots',
            'focusOverlayGfxFiles',
            'gfxIndex',
            'localisationIndex',
            'previewLocalisation',
        ];
    }

    constructor(uri: vscode.Uri, panel: vscode.WebviewPanel) {
        super(uri, panel);
        // Read from the live document so a parallel update clearing `this.content` can never make
        // the loader parse an empty string, which would show "No focus tree".
        this.focusTreeLoader = new FocusTreeLoader(
            getRelativePathInWorkspace(this.uri),
            () => Promise.resolve(getDocumentByUri(this.uri)?.getText() ?? this.content ?? ''),
        );
        this.subscriptions.push(this.focusTreeLoader.onLoadDone(r => this.updateDependencies(r.dependencies)));
        this.subscriptions.push(this.panel.webview.onDidReceiveMessage(msg => {
            if (msg?.command === 'ready') {
                this.signalWebviewReady();
                // Bug #36: the webview re-posts `ready` after VS Code reloads it (e.g. on hide->show),
                // which drops both the in-place structural update and the pushed icon CSS. Restore the
                // update first (it rebuilds #focustreeplaceholder) then the icon CSS: #ft-progressive-icons
                // lives outside that element and survives the rebuild, so this mirrors a fresh load
                // (structure, then icons stream in) and both orders would in fact work.
                this.repostLatestUpdate();
                this.repushCachedIconStyles();
                if (this.renderError !== undefined) {
                    this.postRenderError();
                }
            } else if (msg?.command === 'setContinuousFocusPosition') {
                void this.setContinuousFocusPosition(msg);
            } else if (msg?.command === 'copyWarnings') {
                void copyTreeWarnings(msg, getRelativePathInWorkspace(this.uri)).catch(error);
            } else if (msg?.command === 'openIconCatalog') {
                void Promise.resolve(host().commands.executeCommand(Commands.OpenFocusIconCatalog)).catch(error);
            }
        }));
        // Belt-and-suspenders for bug #36: also restore icons when the panel becomes visible again.
        this.subscriptions.push(this.panel.onDidChangeViewState(() => {
            if (this.panel.visible) {
                this.repushCachedIconStyles();
            }
        }));
    }

    // Writes a continuous focus box dropped in the webview back to the previewed document. The
    // document is left unsaved; the edit re-renders the preview like any other change.
    private async setContinuousFocusPosition(msg: { file?: unknown; start?: unknown; treeId?: unknown; x?: unknown; y?: unknown }): Promise<void> {
        const { file, start, treeId, x, y } = msg;
        if (typeof file !== 'string' || typeof start !== 'number' || typeof treeId !== 'string' || typeof x !== 'number' || typeof y !== 'number'
            || !Number.isFinite(x) || !Number.isFinite(y) || file !== getRelativePathInWorkspace(this.uri)) {
            return;
        }

        try {
            const document = getDocumentByUri(this.uri) ?? await host().workspace.openTextDocument(this.uri);
            const edit = computeContinuousFocusEdit(document.getText(), start, treeId, x, y);
            if (!edit) {
                void host().window.showWarningMessage(localize('focustree.continuousstale',
                    'The focus tree changed since the preview was drawn. Drag the continuous focus box again.'));
                return;
            }

            const workspaceEdit = new (host().WorkspaceEdit)();
            workspaceEdit.replace(document.uri, new (host().Range)(document.positionAt(edit.start), document.positionAt(edit.end)), edit.newText);
            await host().workspace.applyEdit(workspaceEdit);
        } catch (e) {
            error(e);
        }
    }

    private repushCachedIconStyles(): void {
        if (this.lastPushedIconCss !== undefined && this.lastPushedIconGeneration === this.iconRenderGeneration && !this.isDisposed) {
            void this.panel.webview.postMessage({ type: 'iconStyles', css: this.lastPushedIconCss });
        }
    }

    private setRenderError(message: string | undefined): void {
        if (this.renderError !== message) {
            this.renderError = message;
            this.postRenderError();
        }
    }

    private postRenderError(): void {
        void this.panel.webview.postMessage({ type: 'renderError', message: this.renderError ?? '' });
    }

    // Object-level fingerprints of the parsed trees. The grid and the layout come from the same load
    // result the payload is built from, so this reproduces the exact values a full payload carries, letting
    // the early-out compare against a baseline seeded from structure.focusTrees without a payload in hand.
    // The live localisation config (index flag + preview language) is folded in too so that a config flip,
    // which refreshes the module flag but does NOT reload the preview, moves the hash and blocks a stale
    // skip. Read once here per call so the early-out compare and the baseline seed use the same values.
    private treeFingerprintsFor(focusTrees: FocusTree[], layout: FocusTreeLayout): { structural: string; icon: string } {
        const cached = this.fingerprintedTrees;
        // focusTreesToDisplay filters into a new array on every call, so compare the trees, not the array.
        if (cached !== undefined && cached.trees.length === focusTrees.length && cached.trees.every((tree, i) => tree === focusTrees[i])) {
            return cached.fingerprints;
        }
        const fingerprints = {
            structural: computeTreeStructuralFingerprint({
                focusTrees,
                gridBox: focusTreeGridBoxFor(layout),
                useConditionInFocus: getFlags().useConditionInFocus,
                xGridSize: layout.spacing.x,
                layout,
                localisationIndex: getFlags().localisationIndex,
                previewLocalisation: getConfiguration().previewLocalisation ?? '',
            }),
            icon: computeTreeIconFingerprint(focusTrees),
        };
        this.fingerprintedTrees = { trees: focusTrees, fingerprints };
        return fingerprints;
    }

    protected override getLoadingShellHtml(): string {
        return loadingShellHtml(localize('focustree.loading.start', 'Preparing focus tree...'));
    }

    protected override beforeRenderAssign(): void {
        // A full (re)load tears the page down: bump the generation so a slow background icon push
        // from the superseded render is dropped instead of overwriting the newer one, and re-arm the
        // ready signal before the replacement page can fire it.
        this.iconRenderGeneration++;
        this.webviewReady = new Promise<void>(resolve => { this.signalWebviewReady = resolve; });
    }

    protected override async onRenderApplied(rendered: LoaderRenderResult, assigned: boolean, sideChanged: boolean): Promise<void> {
        if (this.pendingTreeFingerprints !== undefined) {
            this.lastTreeStructural = this.pendingTreeFingerprints.structural;
            this.lastTreeIcon = this.pendingTreeFingerprints.icon;
            this.pendingTreeFingerprints = undefined;
        }
        if (assigned) {
            // The page reloaded with placeholder icons baked into its html. Resolve the real ones in
            // the background and stream them in; not awaited, so the tree stays on screen meanwhile.
            if (rendered.update !== undefined) {
                void this.pushIconStyles(this.iconRenderGeneration);
            }
            return;
        }
        if (sideChanged) {
            // The structure was patched in place (or was unchanged) but the icon set moved. Awaited,
            // not backgrounded, so it stays on the render queue and never runs a second concurrent
            // load against the loader.
            await this.repushResolvedIconStyles();
        }
    }

    // An edit of the tree is also when a picture or a .gfx written by another program is noticed:
    // nothing reports those, and the names in the tree stay as they are. Asked only once the edit
    // itself is on the page.
    protected override async sendPartialUpdate(document: vscode.TextDocument, dependencyChanged = false): Promise<void> {
        await super.sendPartialUpdate(document, dependencyChanged);
        if (!dependencyChanged && !this.isDisposed && await this.iconSourcesChanged?.()) {
            await super.sendPartialUpdate(document, true);
        }
    }

    protected async renderContent(
        document: vscode.TextDocument,
        uri: vscode.Uri,
        webview: vscode.Webview,
        options: RenderContentOptions,
    ): Promise<LoaderRender | null> {
        if (options.dependencyChanged) {
            this.dependencyEpoch++;
        }
        const renderEpoch = ++this.renderEpoch;
        if (!options.partial) {
            // A full render replaces the page, so the previous icon push is already obsolete.
            this.iconRenderGeneration++;
        }
        const token = new BuildToken(() => this.isDisposed || this.renderEpoch !== renderEpoch);
        this.pendingTreeFingerprints = undefined;
        this.fingerprintedTrees = undefined;
        this.content = document.getText();
        // Progress is only reported for a full render: a partial update patches a tree that is
        // already on screen, so its spinner would be noise.
        const progress = options.partial ? undefined : (message: string, current?: number, total?: number) => {
            void this.panel.webview.postMessage({ type: 'progress', message, current, total });
        };
        this.focusTreeLoader.setProgressListener(progress);
        try {
            if (options.partial && !options.dependencyChanged && await this.unchangedBeforeRender()) {
                return null;
            }

            // Phase 1 (cheap): render the focus-tree structure with placeholder icons so the tree
            // appears immediately even when the (slow) DDS->PNG icon conversion would blow the
            // render budget. The rendered focus/inlay HTML is identical to a full render, only the
            // styleTable's icon CSS differs, so the change detection below costs no icon work.
            let structure: FocusTreePayload | null;
            let parsedWithoutTrees = false;
            try {
                structure = await withTimeout(
                    buildFocusTreePayload(this.focusTreeLoader, progress, {
                        resolveIcons: false, dependencyChanged: options.dependencyChanged, token, reportSyntaxErrors: true,
                        onNoFocusTrees: () => { parsedWithoutTrees = true; },
                    }),
                    focusTreeRenderTimeout,
                    () => {
                        // The wrapper gives up but the build runs on: cancel it so the abandoned work
                        // stops at its next check instead of rendering the whole tree unseen.
                        token.cancel();
                        if (options.partial) {
                            return undefined;
                        }
                        progress?.(localize('focustree.loading.slow', 'Still working on a heavy focus tree...'));
                        return new TimeoutError();
                    },
                );
            } catch (e) {
                // A cancelled build is one the preview no longer wants (closed or superseded): keep
                // the current page and report nothing. An error page or "No focus tree" would
                // misdescribe why the render stopped.
                if (e instanceof CancelledError || (token.isCancellationRequested && !(e instanceof TimeoutError))) {
                    return null;
                }
                error(e);
                if (e instanceof HoiSyntaxError) {
                    if (options.partial && this.lastStructurePayload !== undefined) {
                        this.setRenderError(localize('focustree.renderstale',
                            'Showing the last available focus tree. {0}', e.message));
                        return null;
                    }
                    this.resetStructureState();
                    return errorPage(webview, uri, e);
                }
                if (options.partial) {
                    return null;
                }
                // Timeout or unexpected failure: show a recoverable panel with a Reload button
                // instead of leaving the user stuck on a dead loading spinner. The error page carries
                // no update listener, so resetting the structure state makes the next edit take the
                // full-reload path instead of posting into a listener-less page.
                this.resetStructureState();
                return buildFocusTreeErrorHtml(webview, uri, e);
            }

            // Cancelled after its last check: the result is as obsolete as a cancelled build's
            // failure, and must not fall into the "No focus tree" path below.
            if (token.isCancellationRequested) {
                return null;
            }

            if (structure === null) {
                if (options.partial && this.lastStructurePayload !== undefined) {
                    // A successful empty parse can clear the syntax warning while the last tree
                    // stays visible. A load failure also returns null, so check what completed.
                    if (parsedWithoutTrees) {
                        this.setRenderError(undefined);
                    }
                    return null;
                }
                this.resetStructureState();
                return buildNoFocusTreeHtml(webview, uri);
            }

            this.setRenderError(undefined);
            return this.renderResultFor(structure, webview, uri);
        } finally {
            this.focusTreeLoader.setProgressListener(undefined);
            this.content = undefined;
        }
    }

    /**
     * Object-level early-out (bug #37): parse the focus trees only and, before paying for any
     * per-focus HTML/style rendering, report unchanged when the parsed structure and icon set both
     * match the last render. loadFocusTreesOnly shares the loader's content-hash cache, so the
     * fall-through buildFocusTreePayload reuses this same parse -- there is no double parse.
     */
    private async unchangedBeforeRender(): Promise<boolean> {
        let trees: { focusTrees: FocusTree[]; layout: FocusTreeLayout } | null = null;
        try {
            trees = await withTimeout(loadFocusTreesOnly(this.focusTreeLoader), focusTreeRenderTimeout);
        } catch (e) {
            // A slow/stuck object-level load must not throw; drop the early-out and let the existing
            // structure pass (with its own timeout handling) take over.
            error(e);
            return false;
        }
        if (trees === null || getFlags().localisationIndex ||
            this.lastTreeStructural === undefined || this.lastTreeIcon === undefined) {
            // Localised text can change without moving the focus-tree fingerprint.
            return false;
        }
        const treeFingerprints = this.treeFingerprintsFor(trees.focusTrees, trees.layout);
        if (treeFingerprints.structural !== this.lastTreeStructural || treeFingerprints.icon !== this.lastTreeIcon) {
            return false;
        }
        // Unchanged parsed structure + icon set and no dependency changed => the focuses and icons
        // already on screen are current, so the whole render can be skipped.
        this.setRenderError(undefined);
        return true;
    }

    /**
     * Turns a structure-only payload into the base's render result. The html is the full page, handed
     * over as a thunk: the base builds it only when it assigns it or flushes a hidden panel back to
     * current content, so a skipped or posted edit never serializes the payload into the page. The
     * update is what a visible page is patched with, and the three fingerprints are the change
     * detection, all computed from the structure payload, so they are the same whether or not the
     * page is ever built:
     *  - `fingerprint` covers everything the rendered page shows, including the styleTable records
     *    that never reach the webview as payload. Always computed from a structure-only payload so
     *    the same edit fingerprints identically whether or not the icon pass has run.
     *  - `shellFingerprint` is the toolbar, which lives in the baked-in shell rather than in the
     *    updatable content, so a change to which toggles it shows needs a full html reload.
     *  - `sideFingerprint` is the class names the page needs rules for plus the dependency epoch: when
     *    it moves the base calls back into onRenderApplied and the real icons are re-resolved and
     *    re-pushed, together with the structure's own rules.
     */
    private renderResultFor(structure: FocusTreePayload, webview: vscode.Webview, uri: vscode.Uri): LoaderRenderResult {
        const styleRecords = structure.styleTable.styleRecords;
        this.lastStructurePayload = structure;
        this.pendingTreeFingerprints = this.treeFingerprintsFor(structure.focusTrees, structure.layout);
        return {
            html: () => buildFocusTreeHtml(structure, webview, uri),
            update: {
                data: {
                    focusTrees: structure.focusTrees,
                    renderedFocus: structure.renderedFocus,
                    renderedInlayWindows: structure.renderedInlayWindows,
                    gridBox: structure.gridBox,
                    useConditionInFocus: structure.useConditionInFocus,
                    xGridSize: structure.xGridSize,
                    layout: structure.layout,
                    renderedShortcuts: structure.renderedShortcuts,
                    renderedShortcutToggle: structure.renderedShortcutToggle,
                },
            },
            fingerprint: computeStructuralFingerprint({
                focusTrees: structure.focusTrees,
                renderedFocus: structure.renderedFocus,
                renderedInlayWindows: structure.renderedInlayWindows,
                gridBox: structure.gridBox,
                useConditionInFocus: structure.useConditionInFocus,
                xGridSize: structure.xGridSize,
                layout: structure.layout,
                renderedShortcuts: structure.renderedShortcuts,
                renderedShortcutToggle: structure.renderedShortcutToggle,
                styleRecords,
            }),
            shellFingerprint: JSON.stringify(structure.toolbarFlags),
            sideFingerprint: JSON.stringify([computeIconSourceFingerprint(styleRecords), this.dependencyEpoch]),
        };
    }

    private resetStructureState(): void {
        this.lastTreeStructural = undefined;
        this.lastTreeIcon = undefined;
        this.pendingTreeFingerprints = undefined;
        this.fingerprintedTrees = undefined;
        this.lastStructurePayload = undefined;
        this.renderError = undefined;
    }

    /**
     * The CSS an icon push posts: the icon pass's own styleTable when no structure render is in play
     * (a test, or a superseded flow), or the latest structure pass's CSS with the icon pass's classes
     * appended over it, which gives a page that was updated in place the rules its old stylesheet
     * does not carry.
     */
    private pushedIconCss(iconTable: StyleTable): string {
        const structure = this.lastStructurePayload;
        return structure === undefined ? iconTable.toRawCss() : structure.styleTable.toRawCss() + iconTable.toRawCss();
    }

    /**
     * Resolves the real focus-icon images (the expensive DDS->PNG pass) in the background and
     * streams the resulting CSS into the already-rendered structure via an `iconStyles` message.
     * Waits for the webview's `ready` signal so the message is never dropped, and drops itself if a
     * newer load superseded it (generation mismatch) or the panel was disposed.
     */
    private async pushIconStyles(generation: number): Promise<void> {
        if (this.isDisposed) {
            return;
        }
        // Cancelled when this push is superseded: the icon generation moves when a newer focus
        // render tears the page down or a newer icon push replaces this one.
        const token = new BuildToken(() => this.isDisposed || this.iconRenderGeneration !== generation);
        try {
            const icons = await buildFocusTreeIconStyles(this.focusTreeLoader, { token });
            if (!icons || generation !== this.iconRenderGeneration || this.isDisposed) {
                return;
            }
            this.iconSourcesChanged = icons.sourcesChanged;
            await this.webviewReady;
            if (generation !== this.iconRenderGeneration || this.isDisposed) {
                return;
            }
            // Checked again right before posting: a build cancelled after its last render check
            // must not publish.
            throwIfCancelled(token);
            const css = this.pushedIconCss(icons.styleTable);
            this.lastPushedIconCss = css;
            this.lastPushedIconGeneration = generation;
            void this.panel.webview.postMessage({ type: 'iconStyles', css });
        } catch (e) {
            // A cancelled build is expected (superseded or closed), not an error to report.
            if (!(e instanceof CancelledError)) {
                error(e);
            }
        }
    }

    /**
     * Icon identities changed on a page that was NOT reloaded: resolve the real icons and refresh
     * the pushed CSS. The `#ft-progressive-icons` element the CSS lands in survives the webview's
     * in-place DOM rebuild, so this needs no full reload.
     */
    private async repushResolvedIconStyles(): Promise<void> {
        if (this.isDisposed) {
            return;
        }
        const startGeneration = this.iconRenderGeneration;
        const token = new BuildToken(() => this.isDisposed || this.iconRenderGeneration !== startGeneration);
        let icons: Awaited<ReturnType<typeof buildFocusTreeIconStyles>> = null;
        try {
            icons = await withTimeout(
                buildFocusTreeIconStyles(this.focusTreeLoader, { token }),
                focusTreeRenderTimeout,
                () => {
                    // The wrapper gives up but the build runs on: cancel it here too.
                    token.cancel();
                },
            );
        } catch (e) {
            // Slow or cancelled icon pass: keep the previously pushed icons rather than blanking them.
            if (!(e instanceof CancelledError)) {
                error(e);
            }
            return;
        }
        if (!icons || this.isDisposed) {
            return;
        }
        // Checked again right before posting: a build cancelled after its last render check
        // must not publish.
        throwIfCancelled(token);
        // Advance the generation so a still-in-flight background pushIconStyles from an earlier load
        // fails its post-await guard instead of overwriting this newer icon CSS (and the cache).
        // The bump + tag + post run without an await between them, so the older push can only post
        // before the bump (then this fresh post lands after it) or drop after seeing the new value.
        const generation = ++this.iconRenderGeneration;
        this.iconSourcesChanged = icons.sourcesChanged;
        const css = this.pushedIconCss(icons.styleTable);
        this.lastPushedIconCss = css;
        this.lastPushedIconGeneration = generation;
        void this.panel.webview.postMessage({ type: 'iconStyles', css });
    }
}

export const focusTreePreviewDef = definePreview({
    type: 'focustree',
    displayName: () => localize('preview.type.focustree', 'Focus tree (common/national_focus/*.txt)'),
    previewConstructor: FocusTreePreview,
});
