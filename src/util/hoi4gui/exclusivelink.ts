import { StyleTable } from '../styletable';
import type { Image } from '../image/imagecache';
import type { Format } from '../../hoiformat/gui';
import { GridBoxConnection, GridBoxItem } from './gridboxcommon';

/**
 * The mutually exclusive link between two nodes of a grid box tree, drawn with the game's own
 * textures instead of a flat red border. Shared by the focus tree and the MIO trait tree, which the
 * game itself draws from the same sprites: `national_focus_exclusive_item` in nationalfocusview.gui
 * and `industrial_organisation_mutually_exclusive_item` in industrial_organization_detail.gui
 * declare the same `GFX_focus_exclusive_line1` strip and the same three `GFX_focus_link_exclusive`
 * frames.
 *
 * The textures are DDS files that have to be decoded and inlined as base64 data URIs, which only
 * the extension host can do. The connections, however, are rendered in the webview
 * (`renderGridBoxCommon` runs there, synchronously), so the webview can only attach a class name
 * and the CSS behind it must be registered on the host. That is the same split `warningstyles.ts`
 * uses, and the class name is likewise a shared constant so the two sides cannot drift apart.
 *
 * This module is imported by the webview bundle, which cannot resolve `vscode`, so it must stay
 * free of extension host imports -- `loadExclusiveLinkImages` in `exclusivelinkimages.ts` does the
 * sprite resolving and hands the result in.
 */
export const exclusiveLinkClass = 'st-focus-exclusive-link';
export const exclusiveLinkVerticalClass = 'st-focus-exclusive-link-vertical';

/** The sprites and 0 based frames the mutually exclusive link is drawn from. */
export interface ExclusiveLinkSpriteSpec {
    lineGfx: string;
    lineFrame: number;
    leftGfx: string;
    leftFrame: number;
    midGfx: string;
    midFrame: number;
    rightGfx: string;
    rightFrame: number;
}

// A `frame = 1` in the gui is the first frame; the sprite frame array is 0 based.
export const defaultExclusiveLinkSprites: ExclusiveLinkSpriteSpec = {
    lineGfx: 'GFX_focus_exclusive_line1',
    lineFrame: 0,
    leftGfx: 'GFX_focus_link_exclusive',
    leftFrame: 1,
    midGfx: 'GFX_focus_link_exclusive',
    midFrame: 0,
    rightGfx: 'GFX_focus_link_exclusive',
    rightFrame: 2,
};

/** How far a gui layout moves the link from the standard one, in pixels; everything defaults to 0. */
export interface ExclusiveLinkOffset {
    startX?: number;
    endX?: number;
    y?: number;
}

/**
 * How the focus tree draws the link beyond the standard layout; the MIO tree takes none of it.
 *
 * `gapUnderMid` stops the line at the mid icon's edges: the icon is partly transparent between its
 * arrows and the `!`, so a line running on under it shows through, where the game's does not.
 * `zIndex` lifts the link above the nodes, which it needs once it runs across the focus name bars.
 * `clampToCentre` keeps the icons on screen, centred, when the ends are set further in than half the
 * link is long, which the focus tree's ends are for a pair closer together than its name bars are wide.
 */
export interface ExclusiveLinkOptions {
    gapUnderMid?: boolean;
    zIndex?: number;
    clampToCentre?: boolean;
}

export interface ExclusiveLinkImages {
    line: Image;
    left: Image;
    mid: Image;
    right: Image;
}

/**
 * A connection element spans node centre to node centre, while the game sizes its exclusive marker
 * from box edge to box edge. Insetting the icons by half a slot minus half an icon lands them on
 * the box edges, and starting the line half an icon further in reproduces the gui, which places
 * `link1` at x=16 against a 32px wide icon drawn at x=0.
 *
 * Exported for the tests, which pin the numbers this produces for the focus tree (96px slot) and
 * the MIO tree (87px slot).
 */
export function exclusiveLinkInsets(slotWidth: number, iconWidth: number): { iconInset: number; lineInset: number } {
    const iconInset = slotWidth / 2 - iconWidth / 2;
    return { iconInset, lineInset: iconInset + iconWidth / 2 };
}

/**
 * Registers the CSS behind `exclusiveLinkClass`. The class is attached to the 1px connection element
 * the grid box emits; both painted layers are pseudo elements positioned against it, which keeps
 * them out of a specificity fight with the per-connection rule that sizes that element.
 *
 * Pass undefined for `images` to get the previous plain red line, which is what the focus tree's
 * structure only render pass and an unresolvable install path both need.
 *
 * Both branches declare the *same* set of properties, deliberately. The focus tree renders in two
 * passes with a StyleTable each, and both end up in the same page in their own <style> element (the
 * structure pass in <head>, the texture pass in #ft-progressive-icons at the top of <body>).
 * StyleTable.raw only de-duplicates within one table, so both rules live in the document and the
 * cascade resolves them property by property. A property declared by only one branch is therefore
 * not overridden but blended in -- which is exactly how the red border used to survive underneath
 * the textures it was replaced by.
 *
 * `offset` moves the link away from where the standard layout draws it, for a focus tree whose gui
 * layout places it elsewhere: `y` moves it down, `startX` and `endX` move its left and right ends to
 * the right. `y` moves only the horizontal link: a vertical one it would slide
 * along its own length.
 *
 * `options` is what the focus tree adds on top; see `ExclusiveLinkOptions`. None of it touches the
 * vertical link.
 *
 * `exclusiveLinkVerticalClass` is the same link for a tree grown sideways (`LEFT` or `RIGHT`), whose
 * pairs share a column. It draws the same horizontal strips, rotated a quarter turn onto the 1px
 * wide connection; the element is a size container so the strips can take its height as their length.
 * `slotHeight` sizes those strips: the slot dimension along the column.
 */
export function registerExclusiveLinkStyles(
    styleTable: StyleTable,
    images: ExclusiveLinkImages | undefined,
    slotWidth: number,
    offset: ExclusiveLinkOffset = {},
    slotHeight: number = slotWidth,
    options: ExclusiveLinkOptions = {},
): void {
    const { startX = 0, endX = 0, y: offsetY = 0 } = offset;
    const px = (value: number) => value === 0 ? '0' : value + 'px';
    // An inset of at most half the link less `half`, so the two ends meet in the middle rather than cross.
    const inset = (value: number, half: number) => options.clampToCentre ? `min(${value}px, calc(50% - ${half}px))` : `${value}px`;

    if (options.zIndex !== undefined) {
        styleTable.raw(`.${exclusiveLinkClass}`, `
            z-index: ${options.zIndex};
        `);
    }

    // Both layers are taller than the 1px connection element they hang off, on purpose.
    styleTable.style('focus-exclusive-link', () => `
        overflow: visible;
    `);
    styleTable.raw(`.${exclusiveLinkVerticalClass}`, `
        container-type: size;
        overflow: visible;
    `);

    if (images === undefined) {
        styleTable.raw(`.${exclusiveLinkVerticalClass}::before`, `
            content: '';
            position: absolute;
            left: 0;
            top: 0;
            width: 0;
            height: 100%;
            border-left: 1px solid red;
            transform-origin: 0 0;
            transform: none;
            background-image: none;
            background-repeat: no-repeat;
            background-position: 0 0;
            background-size: auto;
        `);
        styleTable.raw(`.${exclusiveLinkVerticalClass}::after`, `
            content: none;
            background-image: none;
        `);
        styleTable.raw(`.${exclusiveLinkClass}::before`, `
            content: '';
            position: absolute;
            left: ${px(startX)};
            right: ${px(-endX)};
            top: ${px(offsetY)};
            height: 0;
            border-top: 1px solid red;
            background-image: none;
            mask-image: none;
        `);
        styleTable.raw(`.${exclusiveLinkClass}::after`, `
            content: none;
            background-image: none;
        `);
        return;
    }

    const { line, left, mid, right } = images;
    const { iconInset, lineInset } = exclusiveLinkInsets(slotWidth, left.width);
    const midHalf = mid.width / 2;
    const lineMask = options.gapUnderMid
        ? `linear-gradient(to right, #000 calc(50% - ${midHalf}px), transparent calc(50% - ${midHalf}px), transparent calc(50% + ${midHalf}px), #000 calc(50% + ${midHalf}px))`
        : 'none';

    styleTable.raw(`.${exclusiveLinkClass}::before`, `
        content: '';
        position: absolute;
        left: ${inset(lineInset + startX, 0)};
        right: ${inset(lineInset - endX, 0)};
        top: ${offsetY - line.height / 2}px;
        height: ${line.height}px;
        border-top: none;
        background-image: url(${line.uri});
        background-repeat: repeat-x;
        background-position: left center;
        background-size: ${line.width}px ${line.height}px;
        mask-image: ${lineMask};
    `);

    // The three icons ride on one element as three background layers: left arrow, mid icon, right
    // arrow, in the same order the game's gui declares them.
    styleTable.raw(`.${exclusiveLinkClass}::after`, `
        content: '';
        position: absolute;
        left: ${inset(iconInset + startX, left.width / 2)};
        right: ${inset(iconInset - endX, right.width / 2)};
        top: ${offsetY - left.height / 2}px;
        height: ${left.height}px;
        background-image: url(${left.uri}), url(${mid.uri}), url(${right.uri});
        background-repeat: no-repeat, no-repeat, no-repeat;
        background-position: left center, center center, right center;
        background-size: ${left.width}px ${left.height}px, ${mid.width}px ${mid.height}px, ${right.width}px ${right.height}px;
    `);

    // A strip laid out along x from the element's top left corner, turned clockwise about that
    // corner so it runs down the column, then moved half its thickness right to centre it on the line.
    const vertical = exclusiveLinkInsets(slotHeight, left.width);
    styleTable.raw(`.${exclusiveLinkVerticalClass}::before`, `
        content: '';
        position: absolute;
        left: 0;
        top: ${vertical.lineInset}px;
        width: calc(100cqh - ${vertical.lineInset * 2}px);
        height: ${line.height}px;
        border-left: none;
        transform-origin: 0 0;
        transform: translateX(${line.height / 2}px) rotate(90deg);
        background-image: url(${line.uri});
        background-repeat: repeat-x;
        background-position: left center;
        background-size: ${line.width}px ${line.height}px;
    `);
    styleTable.raw(`.${exclusiveLinkVerticalClass}::after`, `
        content: '';
        position: absolute;
        left: 0;
        top: ${vertical.iconInset}px;
        width: calc(100cqh - ${vertical.iconInset * 2}px);
        height: ${left.height}px;
        transform-origin: 0 0;
        transform: translateX(${left.height / 2}px) rotate(90deg);
        background-image: url(${left.uri}), url(${mid.uri}), url(${right.uri});
        background-repeat: no-repeat, no-repeat, no-repeat;
        background-position: left center, center center, right center;
        background-size: ${left.width}px ${left.height}px, ${mid.width}px ${mid.height}px, ${right.width}px ${right.height}px;
    `);
}

/**
 * Swaps the plain line of a mutually exclusive link for the game's own textures, but only when both
 * nodes share a row. Any other pair takes renderGridBoxConnection's L-shaped corner path, which
 * draws borders on two edges of a tall box, where a horizontal texture would be wrong -- and for the
 * focus tree the schema already warns about such a pair. Deciding this here instead of while the
 * items are built is what makes the target's row known: resolving it there would mean positioning
 * nodes the branch filter has dropped, which would shift the tree's left padding.
 *
 * The game links only neighbors. Of three nodes in a row that all exclude each other, the outer two get
 * no link of their own, which would run across the name of the one between them.
 *
 * Runs in the webview, on the items about to go into `renderGridBoxCommon`. `format` is the grid
 * box's: a `LEFT` or `RIGHT` grid puts a row in one screen column, which takes the vertical link.
 * `canHideApart` says whether a node can leave the page while a link over it stays; such a link is kept.
 */
export function applyExclusiveLinkStyle(
    items: GridBoxItem[],
    format: Format['_name'] = 'up',
    canHideApart: (middle: GridBoxItem, link: GridBoxConnection) => boolean = () => false,
): void {
    const linkClass = format === 'left' || format === 'right' ? exclusiveLinkVerticalClass : exclusiveLinkClass;
    const itemById = new Map(items.map(item => [item.id, item]));
    // Every node an item excludes or is excluded by on its row, since only one of a pair has to name the other.
    const partners = new Map(items.map(item => [item, new Set<GridBoxItem>()]));
    for (const item of items) {
        for (const conn of item.connections) {
            const target = itemById.get(conn.target);
            if (conn.targetType === 'related' && target?.gridY === item.gridY) {
                partners.get(item)!.add(target);
                partners.get(target)!.add(item);
            }
        }
    }
    const isJoinedBetween = (a: GridBoxItem, b: GridBoxItem, link: GridBoxConnection) =>
        [...partners.get(a)!].some(middle => partners.get(b)!.has(middle)
            && (middle.gridX - a.gridX) * (middle.gridX - b.gridX) < 0
            && !canHideApart(middle, link));

    const drawn: Record<string, true> = {};
    for (const item of items) {
        const kept: GridBoxConnection[] = [];
        for (const conn of item.connections) {
            const target = itemById.get(conn.target);
            if (conn.targetType !== 'related' || target?.gridY !== item.gridY) {
                kept.push(conn);
                continue;
            }
            if (isJoinedBetween(item, target, conn)) {
                continue;
            }

            // Both nodes of a pair push a connection to the other, so the link is drawn twice on
            // top of itself. That is invisible for a 1px border but double composites the
            // semi-transparent textures; both connections carry the same set of branch classes, so
            // dropping either one of them is safe.
            const key = item.id < conn.target
                ? item.id + ' ' + conn.target
                : conn.target + ' ' + item.id;
            if (drawn[key]) {
                continue;
            }
            drawn[key] = true;

            conn.style = 'none';
            conn.classNames = (conn.classNames ?? '') + ' ' + linkClass;
            kept.push(conn);
        }
        item.connections = kept;
    }
}
