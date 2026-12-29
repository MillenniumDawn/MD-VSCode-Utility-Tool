import { StyleTable } from "../util/styletable";
import { registerWarningStyles, warningListClass } from "../util/hoi4gui/warningstyles";
import { Localizer, iconButtonHtml } from "./toolbaricons";

export const TOOLBAR_HEIGHT = 52;

export function renderPreviewShell(styleTable: StyleTable, contentId: string, toolbar: () => string, dragger = false): string {
	const drag = dragger ? `
        <div id="dragger" class="${styleTable.style("dragger", () => `
            width: 100vw;
            height: 100vh;
            position: fixed;
            left:0;
            top:0;
        `)}"></div>` : "";
	return `${drag}
        <div id="${contentId}" class="${styleTable.style(contentId, () => `
            position: relative;
            top: ${TOOLBAR_HEIGHT}px;
        `)}"></div>
        ${toolbar()}
    `;
}

export function toolbarWrapper(styleTable: StyleTable, content: () => string): string {
	return `<div class="toolbar-outer ${styleTable.style("toolbar-height", () => `box-sizing: border-box; height: ${TOOLBAR_HEIGHT}px;`)}">
        <div class="toolbar">
            ${content()}
        </div>
    </div>`;
}

export function toggleHtml(labelStyle: string, id: string, text: string): string {
	return `
        <label for="${id}" class="${labelStyle}">${text}</label>
        <input type="checkbox" id="${id}">`;
}

export function searchHtml(labelStyle: string, prefix: string, text: string, inputStyle?: string): string {
	return `
        <label for="${prefix}-searchbox" class="${labelStyle}">${text}</label>
        <input id="${prefix}-searchbox"${inputStyle === undefined ? "" : ` class="${inputStyle}"`} type="text" />
        <span id="${prefix}-search-count" class="${prefix}-search-count"></span>`;
}

// A labelled dropdown that gives up width in a short strip, to 120px and its margin, so what follows
// it stays in view. The grid is one level in because the webviews show the container with
// display:block. With `nativeOptions` it is a native select, otherwise a div the webview fills.
export function shrinkingDropdownHtml(
	styleTable: StyleTable,
	containerId: string,
	id: string,
	label: string,
	{ selectClass = "", containerClass = "", nativeOptions }: { selectClass?: string; containerClass?: string; nativeOptions?: string } = {},
): string {
	const rowClass = styleTable.style("conditionRow", () => `display:grid; grid-template-columns:auto minmax(130px, max-content); align-items:baseline; white-space:nowrap`);
	const attributes = `id="${id}" class="select multiple-select ${styleTable.style("shrinkingSelect", () => `width:100%; overflow:hidden;`)} ${selectClass}" tabindex="0" role="combobox"`;
	return `
        <div id="${containerId}" class="${styleTable.style("conditionContainer", () => `flex-shrink:1`)} ${containerClass}">
            <div class="${rowClass}">
                <label for="${id}" class="${styleTable.style("conditionLabel", () => `margin-right:5px; white-space:pre`)}">${label}</label>
                <div class="select-container ${styleTable.style("marginRight10", () => `margin-right:10px`)}">
                    ${nativeOptions === undefined ? `<div ${attributes}><span class="value"></span></div>` : `<select ${attributes}>${nativeOptions}</select>`}
                </div>
            </div>
        </div>`;
}

export function filterOption(value: string, text: string, glyph?: string): string {
	return `<div class="option" value="${value}"${glyph === undefined ? "" : ` data-glyph="${glyph}"`}>${text}</div>`;
}

export function filterSelectHtml(styleTable: StyleTable, labelStyle: string, prefix: string, text: string, options: string[]): string {
	return `
        <div id="${prefix}-filter-container">
            <label for="${prefix}-filters" class="${labelStyle}">${text}</label>
            <div class="select-container ${styleTable.style("marginRight10", () => `margin-right:10px`)}">
                <div id="${prefix}-filters" class="select multiple-select" tabindex="0" role="combobox">
                    <span class="value"></span>
                    ${options.join("\n                    ")}
                </div>
            </div>
        </div>`;
}

// The warnings panel a tree preview opens from its toolbar, over the whole tree; the webview fills
// #warnings. The marker and list rules go into the same shell stylesheet, which is serialized once
// before any render, so the webview can attach them to freshly rendered nodes. See warningstyles.ts.
export function warningPanelHtml(styleTable: StyleTable): string {
	registerWarningStyles(styleTable);
	return `
    <div id="warnings-container" class="${styleTable.style("warnings-container", () => `
        height: 100vh;
        width: 100vw;
        position: fixed;
        top: 0;
        left: 0;
        padding-top: ${TOOLBAR_HEIGHT}px;
        background: var(--vscode-editor-background);
        box-sizing: border-box;
        display: none;
    `)}">
        <div id="warnings" class="${warningListClass}"></div>
    </div>`;
}

// Shown by the webview only while a prerequisite trace is active, so there is always a visible
// way out of the dimmed view. Hidden through an inline display rather than the `hidden`
// attribute: the class below sets a display of its own, which would win over `[hidden]`.
// The id being traced can be long, so it is cut short unless the pane is wide.
export function traceStatusHtml(styleTable: StyleTable, localize: Localizer): string {
	return `
        <div id="trace-status-container" style="display:none" class="${styleTable.style("traceStatusContainer", () => `margin-left:10px; align-items:center;`)}">
            <span id="trace-status" class="${styleTable.style("traceStatus", () => `margin-right:5px; opacity:0.8; max-width:max(9em, 100vw - 1000px); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;`)}"></span>
            ${iconButtonHtml("clearTrace", localize, { domId: "clear-trace" })}
        </div>`;
}
