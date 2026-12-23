import type * as vscode from 'vscode';
import { getSpriteByGfxName, Image, getImageByPath } from '../../util/image/imagecache';
import { localize, i18nTableAsScript } from '../../util/i18n';
import { randomString, jsonForScript } from '../../util/common';
import { HOIPartial, toNumberLike, toStringAsSymbolIgnoreCase } from '../../hoiformat/schema';
import { escapeAttr, htmlEscape } from '../../util/html';
import { GridBoxType } from '../../hoiformat/gui';
import { MioLoader } from './loader';
import { renderLoaderFile } from '../loaderrender';
import { TOOLBAR_HEIGHT, toolbarWrapper, traceStatusHtml, warningPanelHtml } from '../toolbarparts';
import { StyleTable, normalizeForStyle } from '../../util/styletable';
import { Mio, MioTrait, TraitEffect } from './schema';
import { getLocalisedTextQuick } from "../../util/localisationIndex";
import { localiseLabel, localiseOptionalText } from '../localise';
import { LoaderRender, RenderContentOptions } from '../loaderpreview';
import { registerExclusiveLinkStyles } from '../../util/hoi4gui/exclusivelink';
import { loadExclusiveLinkImages } from '../../util/hoi4gui/exclusivelinkimages';
import { getPreviewOptions } from '../../util/previewoptions';
import { registerTraceStyles } from '../../util/hoi4gui/tracestyles';
import { conditionToString } from '../../hoiformat/condition';
import { actionGroupHtml, iconButtonHtml } from '../toolbaricons';

const defaultTraitIcon = 'gfx/interface/goals/goal_unknown.dds';
const traitEffectIconMap: Record<TraitEffect, string> = {
    equiment: 'GFX_design_team_icon',
    production: 'GFX_industrial_manufacturer_icon',
    organization: 'GFX_organization_modifier_icon',
};

export async function renderMioFile(loader: MioLoader, uri: vscode.Uri, webview: vscode.Webview, options?: RenderContentOptions): Promise<LoaderRender> {
    return renderLoaderFile(loader, uri, webview, options, {
        debugLabel: 'Loader session mio',
        scripts: ['common.js', 'miopreview.js'],
        styles: ['codicon.css', 'common.css'],
        serverStylesId: 'mio-server-styles',
        buildPage: async (result, styleTable) => {
            const mios = result.mios;
            if (mios.length === 0) {
                return localize('miopreview.nomio', 'No military industrial organization defined.');
            }
            mios.sort((a, b) => a.id.localeCompare(b.id));
            const jsCodes: string[] = [];
            const styleNonce = randomString(32);
            const { baseContent, data } = await renderMios(mios, styleTable, result.gfxFiles, jsCodes, styleNonce, loader.file);
            jsCodes.push(i18nTableAsScript());
            return { content: baseContent, data, scripts: jsCodes.map(content => ({ content })), styles: [{ nonce: styleNonce }] };
        },
    });
}

const leftPadding = 50;
const topPadding = 50;
const xGridSize = 87;
const yGridSize = 117;

// The toolbar toggles whose position is remembered between panels. Read on the host because that is
// where they are stored; the defaults live with the toggles in miopreview.ts.
const previewOptionKeys = ['mio.showIncludedTraits', 'mio.showGrid', 'mio.showOverlaps'];

async function renderMios(mios: Mio[], styleTable: StyleTable, gfxFiles: string[], jsCodes: string[], styleNonce: string, file: string): Promise<{ baseContent: string; data: Record<string, unknown> }> {

    const gridBox: HOIPartial<GridBoxType> = {
        position: { x: toNumberLike(leftPadding), y: toNumberLike(topPadding) },
        format: toStringAsSymbolIgnoreCase('up'),
        size: { width: toNumberLike(xGridSize), height: undefined },
        slotsize: { width: toNumberLike(xGridSize), height: toNumberLike(yGridSize) },
    } as HOIPartial<GridBoxType>;

    // The textures for a mutually exclusive pair of traits, drawn the way the game's
    // `industrial_organisation_mutually_exclusive_item` composes them. Unresolvable sprites (no
    // install path) leave the class on the plain red line, which is what the tree drew before.
    registerExclusiveLinkStyles(styleTable, await loadExclusiveLinkImages(), xGridSize);

    // The mio dropdown <option> list. Built once and shared between the initial toolbar render and
    // the update payload, so an in-place update refreshes the (localised) labels and add/remove of
    // organizations without a full reload. The labels use server-only localisation, so the webview
    // can't rebuild them from `mios` alone — it swaps this html into the stable <select>.
    const mioOptionsHtml = await renderMioOptions(mios);

    // The webview attaches the trace classes after every render, so their rules go into this shell
    // stylesheet, which is serialized before any render. See tracestyles.ts.
    registerTraceStyles(styleTable, 'miopreviewplaceholder');

    const baseContent = (
        `<div id="dragger" class="${styleTable.style('dragger', () => `
            width: 100vw;
            height: 100vh;
            position: fixed;
            left:0;
            top:0;
        `)}"></div>` +
        `<div id="miopreviewcontent" class="${styleTable.style('miopreviewcontent', () => `top:${TOOLBAR_HEIGHT}px;left:-20px;position:relative`)}">
            <div id="miopreviewplaceholder"></div>
        </div>` +
        warningPanelHtml(styleTable) +
        await renderToolBar(mios, styleTable, mioOptionsHtml)
    );

    const renderedTrait: Record<string, Record<string, string>> = {};
    // Traits render one at a time, in the organization's order: each adds its styles as it goes, and
    // the unchanged-update check hashes the stylesheet and the payload in order. Their pictures are
    // fetched together first, so the loads still overlap.
    await Promise.all(mios.flatMap(mio => Object.values(mio.traits)).map(trait => loadTraitPictures(trait, gfxFiles)));
    for (const mio of mios) {
        const renderedTraitForMio: Record<string, string> = {};
        renderedTrait[mio.id] = renderedTraitForMio;
        for (const trait of Object.values(mio.traits)) {
            renderedTraitForMio[trait.id] = (await renderTrait(trait, styleTable, gfxFiles, file)).replace(/\s\s+/g, ' ');
        }
    }

    const renderedHeaders: Record<string, string> = {};
    for (const mio of mios) {
        renderedHeaders[mio.id] = (await renderTreeHeaders(mio, styleTable)).replace(/\s\s+/g, ' ');
    }

    // jsonForScript, not JSON.stringify: organization and trait ids come straight from the
    // workspace, and one containing `</script` would end the inline script and spill the rest
    // into the document.
    jsCodes.push('window.mios = ' + jsonForScript(mios));
    jsCodes.push('window.renderedTrait = ' + jsonForScript(renderedTrait));
    jsCodes.push('window.renderedHeaders = ' + jsonForScript(renderedHeaders));
    jsCodes.push('window.gridBox = ' + jsonForScript(gridBox));
    jsCodes.push('window.styleNonce = ' + jsonForScript(styleNonce));
    jsCodes.push('window.xGridSize = ' + xGridSize);
    jsCodes.push('window.previewOptions = ' + jsonForScript(getPreviewOptions(previewOptionKeys)));

    return {
        baseContent,
        // The globals the webview's buildContent re-renders from. gridBox/xGridSize are constants,
        // but resending them keeps the update self-contained (they don't destabilize the change hash
        // since they never vary).
        // mioOptionsHtml lets the webview refresh the dropdown while keeping the element + listener.
        data: { mios, renderedTrait, renderedHeaders, gridBox, xGridSize, mioOptionsHtml },
    };
}

async function renderMioOptions(mios: Mio[]): Promise<string> {
    return (await Promise.all(mios.map(async (mio, i) => {
        const localizedText = await localiseLabel(mio.id, 'key-first');
        return `<option value="${i}">${htmlEscape(localizedText)}</option>`;
    }))).join('');
}

async function renderToolBar(mios: Mio[], styleTable: StyleTable, mioOptionsHtml: string): Promise<string> {
    // Always render the dropdown (wrapped like #condition-container so it stays one toolbar flex
    // item) so an in-place update can refresh its options and its change listener never re-binds.
    // Hidden for the single-org case; the webview toggles this via #mio-select-container.
    const mioSelect = `
        <div id="mio-select-container" class="${mios.length <= 1 ? styleTable.style('mio-select-hidden', () => `display:none`) : ''}">
            <label for="mios" class="${styleTable.style('miosLabel', () => `margin-right:5px`)}">${localize('miopreview.mio', 'Military Industrial Organization: ')}</label>
            <div class="select-container ${styleTable.style('marginRight10', () => `margin-right:10px`)}">
                <select id="mios" class="select multiple-select" tabindex="0" role="combobox">
                    ${mioOptionsHtml}
                </select>
            </div>
        </div>`;

    const conditions = `
        <div id="condition-container">
            <label for="conditions" class="${styleTable.style('conditionsLabel', () => `margin-right:5px`)}">${localize('miopreview.conditions', 'Conditions: ')}</label>
            <div class="select-container ${styleTable.style('marginRight10', () => `margin-right:10px`)}">
                <div id="conditions" class="select multiple-select" tabindex="0" role="combobox" class="${styleTable.style('conditionsLabel', () => `max-width:400px`)}">
                    <span class="value"></span>
                </div>
            </div>
        </div>`;

    const toggles = `
        <label for="show-included-traits" class="${styleTable.style('toggleLabel', () => `margin-right:5px`)}">${localize('miopreview.showInheritedTraits', 'Show inherited traits')}</label>
        <input type="checkbox" id="show-included-traits" class="${styleTable.style('marginRight30', () => `margin-right:30px`)}">
        <label for="show-grid" class="${styleTable.style('toggleLabel', () => `margin-right:5px`)}">${localize('miopreview.showGrid', 'Show grid')}</label>
        <input type="checkbox" id="show-grid" class="${styleTable.style('marginRight30', () => `margin-right:30px`)}">
        <label for="show-overlaps" class="${styleTable.style('toggleLabel', () => `margin-right:5px`)}">${localize('miopreview.showOverlaps', 'Show overlapping traits')}</label>
        <input type="checkbox" id="show-overlaps" class="${styleTable.style('marginRight10', () => `margin-right:10px`)}">`;

    // The warning buttons are always enabled: an edit can bring in the first warning without a
    // reload, and the panel says so when there is none.
    const actions = actionGroupHtml({
        showWarnings: iconButtonHtml('showWarnings', localize, { domId: 'show-warnings', on: false }),
        warningMarkers: iconButtonHtml('warningMarkers', localize, { domId: 'toggle-warning-markers', on: true }),
        copyWarnings: iconButtonHtml('copyWarnings', localize, { domId: 'copy-warnings' }),
        clearTrace: traceStatusHtml(styleTable, localize),
    });

    return toolbarWrapper(styleTable, () => `${mioSelect}
            ${conditions}
            ${toggles}
            ${actions}`);
}

// Column headers declared by `tree_header_text` blocks. Each sits above the trait grid at its
// column x. The header text is localised here (server side); the raw key is the fallback. The
// containing layer is positioned client side so it lines up with the dynamically-computed grid
// origin, so each header only carries its column offset (left = x * xGridSize).
async function renderTreeHeaders(mio: Mio, styleTable: StyleTable): Promise<string> {
    return (await Promise.all(mio.textHeaders.map(async header => {
        const text = (await getLocalisedTextQuick(header.text)) ?? header.text;
        return `<div class="
            ${styleTable.style('mio-tree-header', () => `
                position: absolute;
                top: 0;
                width: ${xGridSize}px;
                text-align: center;
                font-size: 11px;
                line-height: 1.1;
                opacity: 0.7;
                white-space: nowrap;
                pointer-events: none;
            `)}
            ${styleTable.oneTimeStyle('mio-tree-header-pos', () => `left: ${header.x * xGridSize}px;`)}
        ">${htmlEscape(text)}</div>`;
    }))).join('');
}

async function renderTrait(trait: MioTrait, styleTable: StyleTable, gfxFiles: string[], file: string): Promise<string> {
    const traitIcon = trait.icon;
    if (traitIcon) {
        const iconObject = traitIcon ? await getTraitIcon(traitIcon, gfxFiles) : null;
        styleTable.style('trait-icon-' + normalizeForStyle(traitIcon ?? '-empty'), () => 
            `${iconObject ? `background-image: url(${iconObject.uri});` : 'background: grey;'}
            background-size: ${iconObject ? iconObject.width: 0}px;`
        );
    }

    styleTable.style('trait-icon-' + normalizeForStyle('-empty'), () => 'background: grey;');
    styleTable.raw(`.${styleTable.name('trait-common')}:hover .${styleTable.name('trait-span')}`, `display:inline-block;`);
    styleTable.raw(`.${styleTable.name('trait-common')}:hover .${styleTable.name('trait-span-display')}`, `margin-top: -12px;`);

    const traitBg = await getSpriteByGfxName(traitBackgroundGfx(trait), gfxFiles);

    // The token may be a quoted string and the localised name is copied verbatim out of the .yml, so
    // both are mod text and are escaped for the context they land in: the title attribute and the body.
    const traitName = await localiseOptionalText(trait.name);

    return `<div
    class="
        ${styleTable.style(trait.specialTraitBackground ? 'trait-bg-special' : 'trait-bg-normal',
            () => traitBg ? `background-image: url(${(traitBg.frame(2) ?? traitBg.image).uri});` : '')}
        ${styleTable.style('trait-background', () => `
            background-position-x: center;
            background-position-y: center;
            background-repeat: no-repeat;
            width: 100%;
            height: 100%;
            text-align: center;
            cursor: pointer;
        `)}"
    >
        <div
        class="
            navigator
            ${styleTable.name('trait-icon-' + normalizeForStyle(traitIcon ?? '-empty'))}
            ${styleTable.style('trait-common', () => `
                background-position-x: center;
                background-position-y: calc(50% - 8px);
                background-repeat: no-repeat;
                width: 100%;
                height: 100%;
                text-align: center;
                cursor: pointer;
            `)}
        "
        start="${trait.token?.start}"
        end="${trait.token?.end}"
        ${file === trait.file ? '' : `file="${escapeAttr(trait.file)}"`}
        title="${escapeAttr(trait.id)}${escapeAttr(await localiseOptionalText(trait.name, '\n'))}\n({{position}})${trait.hasVisible ? escapeAttr('\n' + localize('miopreview.visibility', 'Visibility: {0}', conditionToString(trait.visible))) : ''}${trait.hasAvailable ? escapeAttr('\n' + localize('miopreview.availability', 'Availability: {0}', conditionToString(trait.available))) : ''}">
            <div class="
                ${styleTable.style('effect-host', () => `
                    text-align: center;
                    position: absolute;
                    width: 100%;
                    top: 73px;
                `)}
            ">
                ${(await Promise.all(trait.effects.map(async (effect) => `
                <span class="
                    ${await styleTable.style('effect-icon-' + effect, async () => {
                        const icon = await getTraitIcon(traitEffectIconMap[effect], gfxFiles);
                        return icon ? `background-image: url(${icon.uri}); width: ${icon.width}px; height: ${icon.height}px;` : '';
                    })}
                    ${styleTable.style('effect-icon', () => `
                        display: inline-block;
                    `)}
                ">
                &nbsp;
                </span>
                `))).join('')}
            </div>
            <span
            class="${styleTable.style('trait-span', () => `
                margin: 10px -400px;
                margin-top: 95px;
                text-align: center;
                display: none;
                position: relative;
                z-index: 5;
            `)}">
            ${htmlEscape(trait.id)}
            </span>
            <br/>
            <span
            class="${styleTable.style('trait-span-display', () => `
                margin: 10px -400px;
                margin-top: 84px;
                text-align: center;
                display: inline-block;
                position: relative;
                z-index: 5;
            `)}">
            ${htmlEscape(traitName)}
            </span>
        </div>
    </div>`;
}

function traitBackgroundGfx(trait: MioTrait): string {
    return trait.specialTraitBackground ? 'GFX_country_spefific_org_trait_button' : 'GFX_industrial_org_trait_button';
}

async function loadTraitPictures(trait: MioTrait, gfxFiles: string[]): Promise<void> {
    await Promise.all([
        trait.icon ? getTraitIcon(trait.icon, gfxFiles) : undefined,
        getSpriteByGfxName(traitBackgroundGfx(trait), gfxFiles),
        ...trait.effects.map(effect => getTraitIcon(traitEffectIconMap[effect], gfxFiles)),
    ]);
}

async function getTraitIcon(name: string, gfxFiles: string[]): Promise<Image | undefined> {
    const sprite = await getSpriteByGfxName(name, gfxFiles);
    if (sprite !== undefined) {
        return sprite.image;
    }

    return await getImageByPath(defaultTraitIcon);
}
