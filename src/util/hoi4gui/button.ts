import { HOIPartial, NumberLike, toNumberLike, toStringAsSymbolIgnoreCase } from "../../hoiformat/schema";
import { getHeight, getWidth, normalizeNumberLike, ParentInfo } from "./common";
import { CorneredTileSprite } from "../image/sprite";
import { ButtonType } from "../../hoiformat/gui";
import { RenderNodeCommonOptions, placeSprite, renderSprite } from './nodecommon';
import { renderInstantTextBox } from "./instanttextbox";

export interface RenderButtonOptions extends RenderNodeCommonOptions {
}

export async function renderButton(button: HOIPartial<ButtonType>, parentInfo: ParentInfo, options: RenderButtonOptions): Promise<string> {
    const placed = await placeSprite(button, parentInfo, options);
    if (placed === undefined) {
        return '';
    }
    const { image, scale } = placed;
    let { x, y } = placed;

    // A tiled sprite is stretched to the size the button declares; any other keeps its texture's.
    const tiled = image instanceof CorneredTileSprite;
    const declared = (length: NumberLike | undefined, parentLength: number): number | undefined => {
        const value = tiled ? normalizeNumberLike(length, parentLength) : undefined;
        return value !== undefined && value > 0 ? value : undefined;
    };
    const size = {
        width: declared(getWidth(button.size), parentInfo.size.width) ?? image.width,
        height: declared(getHeight(button.size), parentInfo.size.height) ?? image.height,
    };
    if (button.centerposition) {
        x += (image.width - size.width) / 2;
        y += (image.height - size.height) / 2;
    }

    return `<div
    start="${button._token?.start}"
    end="${button._token?.end}"
    class="
        ${options.enableNavigator ? 'navigator navigator-highlight' : ''}
        ${options.styleTable.style('positionAbsolute', () => `position: absolute;`)}
        ${options.styleTable.oneTimeStyle('button', () => `
            left: ${x}px;
            top: ${y}px;
            width: ${size.width * scale}px;
            height: ${size.height * scale}px;
        `)}
    ">
        ${renderSprite({x: 0, y: 0}, size, image, button.frame ?? 0, scale, options)}
        ${await renderInstantTextBox({
            ...button,
            position: { x: toNumberLike(0), y: toNumberLike(0) },
            bordersize: { x: toNumberLike(0), y: toNumberLike(0) },
            maxheight: toNumberLike(size.height * scale),
            maxwidth: toNumberLike(size.width * scale),
            font: button.buttonfont,
            text: button.buttontext ?? button.text,
            format: toStringAsSymbolIgnoreCase('center'),
            vertical_alignment: 'center',
            orientation: toStringAsSymbolIgnoreCase('upper_left')
        }, parentInfo, { ...options, enableNavigator: undefined })}
    </div>`;
}
