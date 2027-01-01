import type * as vscode from "vscode";
import { parseHoi4File } from "../../hoiformat/hoiparser";
import { getSpriteTypes, SpriteType } from "../../hoiformat/spritetype";
import { localize, i18nTableAsScript } from "../../util/i18n";
import { parseGfxOffHost } from "../../util/image/imagedecoder";
import { escapeAttr, html, htmlEscape, previewedFileUriScript, errorPage } from "../../util/html";
import { StyleTable } from "../../util/styletable";
import { uriToFilePathWhenPossible } from "../../util/vsccommon";
import { LoaderRenderResult } from "../updateablepreview";

// Renders the .gfx preview as a full html doc plus an in-place update payload. The update carries the
// sprite list markup (contentHtml) and the CSS (styleCss); the webview swaps only the image-list
// innerHTML on edit, so the filter bar, scroll and the filter input's listeners survive. No texture
// is read here: each card names its texture, and the webview asks for the picture when the card
// scrolls into view. `pictureRevision` moves when a picture the page holds changed on disk, so that
// an otherwise identical render is still posted.
// A parse/render error returns a plain-string html with no update, which flips the loaded page to
// not-update-capable so the next valid render does a full reload.
export async function renderGfxFile(
	fileContent: string,
	uri: vscode.Uri,
	webview: vscode.Webview,
	pictureRevision = 0,
): Promise<LoaderRenderResult> {
	try {
		const spriteTypes = await parseGfxOffHost(fileContent) ?? getSpriteTypes(
			parseHoi4File(
				fileContent,
				localize("infile", "In file {0}:\n", uriToFilePathWhenPossible(uri)),
				{ closeBlocksAtEof: true },
			),
		);
		const styleTable = new StyleTable();
		const imageList = spriteTypes.map((st) => renderSpriteType(st, styleTable)).join("");
		styleMissingImage(styleTable);
		const baseContent =
			renderFilterBar(styleTable) + renderImageList(imageList, styleTable);
		return {
			html: () => html(
				webview,
				baseContent,
				[previewedFileUriScript(uri), { content: i18nTableAsScript() }, "common.js", "gfx.js"],
				[
					"common.css",
					{ id: "gfx-server-styles", content: styleTable.toRawCss() },
				],
			),
			update: {
				styleCss: styleTable.toRawCss(),
				data: { contentHtml: imageList, pictureRevision },
			},
		};
	} catch (e) {
		return {
			html: errorPage(webview, uri, e),
		};
	}
}

function renderFilterBar(styleTable: StyleTable): string {
	return `<div
    class="${styleTable.style(
			"filterBar",
			() => `
        position: fixed;
        padding-top: 10px;
        padding-left: 20px;
        width: 100%;
        height: 30px;
        top: 0;
        left: 0;
        background: var(--vscode-editor-background);
        border-bottom: 1px solid var(--vscode-panel-border);
    `,
		)}">
        <label for="filter" class="${styleTable.style("filterLabel", () => `margin-right:5px`)}">${localize("gfx.filter", "Filter: ")}</label>
        <input
            id="filter"
            type="text"
        />
    </div>`;
}

function renderImageList(imageList: string, styleTable: StyleTable): string {
	return `<div
        id="gfx-image-list"
        data-missing-title="${escapeAttr(localize("gfx.imagenotfound", "Image not found"))}"
        class="${styleTable.style("imageList", () => `margin-top: 40px`)}">
        ${imageList}
    </div>`;
}

// The MISSING box, which the webview builds from these names for a texture it cannot be given.
function styleMissingImage(styleTable: StyleTable): void {
	styleTable.style(
		"missingImageOuter",
		() => `
        height: 100px;
        width: 100px;
        background: grey;
        margin: auto;
        display: table;
    `,
	);
	styleTable.style("missingImageInner", () => `display:table-cell;vertical-align:middle;color:black;`);
}

function renderSpriteType(
	spriteType: SpriteType,
	styleTable: StyleTable,
): string {
	return `<div
        id="${escapeAttr(spriteType.name)}"
        class="
            spriteTypePreview
            navigator
            ${styleTable.style(
							"spriteTypePreview",
							() => `
                display: inline-block;
                text-align: center;
                margin: 10px;
                cursor: pointer;
            `,
						)}
        "
        start="${spriteType.token?.start}"
        end="${spriteType.token?.end}"
        title="${htmlEscape(spriteType.name)}"
        data-texture="${escapeAttr(spriteType.texturefile)}"
        data-frames="${spriteType.noofframes}">
        <div class="gfxPicture ${styleTable.style(
					// Stands in until the picture arrives, at the size of the MISSING box: the real size
					// is only known once the texture has been read.
					"gfxPicturePending",
					() => `
                display: inline-block;
                width: 100px;
                height: 100px;
            `,
				)}" aria-hidden="true"></div>
        <p class="
            ${styleTable.style(
							"imageName-common",
							() => `
                min-width: 120px;
                max-width: 120px;
                overflow: hidden;
                text-overflow: ellipsis;
                margin-top: 0
            `,
						)}
        ">
            ${htmlEscape(spriteType.name)}
        </p>
    </div>`;
}
