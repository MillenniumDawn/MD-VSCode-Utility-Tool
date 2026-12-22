import { HOIPartial, NumberLike, toNumberLike, toStringAsSymbolIgnoreCase } from '../../hoiformat/schema';
import { ButtonType, ContainerWindowType, GridBoxType, GuiFile, PositionType } from '../../hoiformat/gui';
import { NumberPosition } from '../../util/common';
import { getWidth, normalizeNumberLike } from '../../util/hoi4gui/common';
import { defaultExclusiveLinkSprites, ExclusiveLinkSpriteSpec } from '../../util/hoi4gui/exclusivelink';
import { defaultFocusLinkSprites, FocusLinkSpriteSpec, focusLinkShapes } from '../../util/hoi4gui/focuslink';

export type FocusTreeLayoutMode = 'standard' | 'gui';

export const nationalFocusViewGuiFile = 'interface/nationalfocusview.gui';

/**
 * Where the layers of one focus sit inside its grid slot, in the numbers the focus renderer writes
 * into its CSS. The standard values are the ones the preview has always used.
 */
export interface FocusItemLayout {
    iconOffsetX: number;
    iconOffsetY: number;
    titlebarOffsetX: number;
    titlebarTop: number;
    overlayOffsetX: number;
    overlayOffsetY: number;
    textOffsetX: number;
    textTop: number;
    // How wide the name may be where it sits on its bar.
    nameWidth: number;
}

// The way the tree grows from its first row, which the game takes from the grid's `format`.
type FocusTreeFormat = 'up' | 'down' | 'left' | 'right';

export interface FocusTreeLayout {
    mode: FocusTreeLayoutMode;
    format: FocusTreeFormat;
    grid: NumberPosition;
    spacing: NumberPosition;
    item: FocusItemLayout;
    // Undefined when both ends are where the standard layout puts them, so a standard page carries
    // nothing extra.
    links?: { parent: NumberPosition; child: NumberPosition };
    // `national_focus_center`: the point of the initial_show_position slot the game centres the view
    // on. Only set when the gui file declares it, so the preview keeps opening at the top left otherwise.
    center?: NumberPosition;
    exclusive: { offsetY: number; startX: number; endX: number; sprites: ExclusiveLinkSpriteSpec };
    // The tiles the prerequisite lines are drawn from: their size, how far they sit off the line,
    // and their sprites.
    prerequisiteLink: { size: number; offset: NumberPosition; sprites: FocusLinkSpriteSpec };
    // The continuous focus box. Only its size comes from the file: the tree's
    // continuous_focus_position replaces the window's own position in the game.
    continuous: { width: number; height: number };
}

export const standardFocusTreeLayout: FocusTreeLayout = {
    mode: 'standard',
    format: 'up',
    grid: { x: 50, y: 50 },
    spacing: { x: 96, y: 130 },
    item: {
        iconOffsetX: 0,
        iconOffsetY: -18,
        titlebarOffsetX: 0,
        titlebarTop: 70,
        overlayOffsetX: 0,
        overlayOffsetY: -3,
        textOffsetX: 0,
        textTop: 85,
        nameWidth: 147,
    },
    // Where the game draws the link: through the middle of the name bar, across the gap between the
    // two bars. The icons' centre sits 28px under the top of `bg` (exclusive item y 28 + exclusive_offset
    // y 24 + half the 32px icon - bg y 40), so 70 + 28 - 65 below the slot centre. The ends sit 80px out
    // from the 164px bar's centre, which is the standard 32px icon inset plus 48.
    exclusive: { offsetY: 33, startX: 48, endX: -48, sprites: defaultExclusiveLinkSprites },
    prerequisiteLink: { size: 16, offset: { x: 0, y: 0 }, sprites: defaultFocusLinkSprites },
    continuous: { width: 770, height: 380 },
};

// What the game's own nationalfocusview.gui declares, which the standard layout was drawn to match.
// The preview's focus is a 96x130 slot, not the game's 165x128 window, so a mod's gui coordinates
// cannot be used as they are: each one moves the standard layout by how far it is from these.
const reference = {
    symbol: { x: 5, y: -44 },
    bg: { x: 5, y: 40 },
    overlay: { x: -9, y: -28 },
    name: { x: 15, y: 58, maxWidth: 147 },
    linkBegin: { x: 80, y: 64 },
    linkEnd: { x: 80, y: 0 },
    exclusiveOffset: { x: 172, y: 24 },
    exclusiveOffsetLeftX: 12,
    exclusiveItem: { x: -5, y: 28 },
    exclusiveOffsetY: 24,
    exclusiveItemY: 28,
    link: { x: -2, y: 0 },
};

type Window = HOIPartial<ContainerWindowType>;

function num(value: NumberLike | undefined): number | undefined {
    return normalizeNumberLike(value, 0);
}

function point(position: HOIPartial<{ x: NumberLike; y: NumberLike }> | undefined): Partial<NumberPosition> {
    return { x: num(position?.x), y: num(position?.y) };
}

/**
 * The pieces of nationalfocusview.gui the shortcut buttons are drawn from: one
 * `focus_tree_shortcut_item` per shortcut, and the `toggle_shortcuts` button that folds them away.
 * Either is undefined when no gui file declares it, and the preview then draws its own.
 */
export interface FocusShortcutGui {
    item?: Window;
    toggle?: HOIPartial<ButtonType>;
}

function topWindows(guiFiles: HOIPartial<GuiFile>[]): Window[] {
    return guiFiles.flatMap(f => f.guitypes).flatMap(t => [...t.containerwindowtype, ...t.windowtype]);
}

/** The sprite of the `bg` button the game draws a focus name on. */
export function findFocusNameBarSprite(guiFiles: HOIPartial<GuiFile>[]): string | undefined {
    const bg = byName(findWindow(topWindows(guiFiles), 'national_focus_item')?.buttontype, 'bg');
    return bg?.quadtexturesprite ?? bg?.spritetype;
}

export function findFocusShortcutGui(guiFiles: HOIPartial<GuiFile>[]): FocusShortcutGui {
    const windows = topWindows(guiFiles);
    return {
        item: findWindow(windows, 'focus_tree_shortcut_item'),
        toggle: byName(findWindow(windows, 'nationalfocusview')?.buttontype, 'toggle_shortcuts'),
    };
}

function findWindow(windows: Window[], name: string): Window | undefined {
    for (const window of windows) {
        if (window.name === name) {
            return window;
        }
    }
    for (const window of windows) {
        const found = findWindow([...window.containerwindowtype, ...window.windowtype], name);
        if (found) {
            return found;
        }
    }
    return undefined;
}

function childWindow(window: Window | undefined, name: string): Window | undefined {
    return window ? [...window.containerwindowtype, ...window.windowtype].find(w => w.name === name) : undefined;
}

// A percentage size has nothing to be a percentage of here, so it keeps the standard value too.
function length(value: NumberLike | undefined): number | undefined {
    const result = num(value);
    return result !== undefined && result > 0 ? result : undefined;
}

function byName<T extends { name?: string }>(elements: T[] | undefined, name: string): T | undefined {
    return elements?.find(e => e.name === name);
}

// The gui names one sprite, the vertical run. When it follows the game's `..._up_down` naming the
// other shapes are its siblings; otherwise only the vertical run is replaced. Its `frame` is only
// the icon's starting frame: the game picks each line's frame by its state.
function focusLinkSprites(icon: { spritetype?: string; quadtexturesprite?: string } | undefined): FocusLinkSpriteSpec {
    const defaults = defaultFocusLinkSprites;
    const name = icon?.spritetype ?? icon?.quadtexturesprite;
    if (name === undefined) {
        return defaults;
    }
    const suffix = '_up_down';
    const prefix = name.endsWith(suffix) ? name.slice(0, -suffix.length) : undefined;
    const gfx = { ...defaults.gfx, up_down: name };
    if (prefix !== undefined) {
        for (const shape of focusLinkShapes) {
            gfx[shape] = `${prefix}_${shape}`;
        }
    }
    return { gfx };
}

function shift(standard: number, value: number | undefined, referenceValue: number): number {
    return value === undefined ? standard : standard + value - referenceValue;
}

// The gui counts frames from 1 and an icon without one shows the first; a missing icon keeps the default.
function frameOf(icon: { frame?: number } | undefined, fallback: number): number {
    return icon === undefined ? fallback : Math.max(0, (icon.frame ?? 1) - 1);
}

/**
 * Builds the focus tree layout from the loaded nationalfocusview.gui. Every value the file does not
 * declare keeps the standard one, so an empty list gives the standard layout in gui mode.
 */
export function buildFocusTreeLayout(guiFiles: HOIPartial<GuiFile>[]): FocusTreeLayout {
    const guiTypes = guiFiles.flatMap(f => f.guitypes);
    const windows = guiTypes.flatMap(t => [...t.containerwindowtype, ...t.windowtype]);
    const positions: Record<string, Partial<NumberPosition>> = {};
    const collectPositions = (list: HOIPartial<PositionType>[]) => {
        for (const position of list) {
            if (position.name && !(position.name in positions)) {
                positions[position.name] = point(position.position);
            }
        }
    };
    guiTypes.forEach(t => collectPositions(t.positiontype));

    const standard = standardFocusTreeLayout;

    // The focus grid is `grid` inside `tree > grid_window`; the game's file has a second gridbox of
    // that name elsewhere, so the path is walked rather than the name looked up.
    const view = findWindow(windows, 'nationalfocusview');
    const gridWindow = childWindow(childWindow(view, 'tree'), 'grid_window');
    const gridBox = byName(gridWindow?.gridboxtype, 'grid');
    const gridPosition = point(gridBox?.position);
    const format = gridBox?.format?._name;

    const spacing = positions['focus_spacing'] ?? {};
    const continuousSize = childWindow(gridWindow, 'continuous_focus_window')?.size;

    const item = findWindow(windows, 'national_focus_item');
    const symbol = point(byName(item?.buttontype, 'symbol')?.position);
    const bg = point(byName(item?.buttontype, 'bg')?.position);
    const overlay = point(byName(item?.icontype, 'overlay')?.position);
    const nameBox = byName(item?.instanttextboxtype, 'name');
    const name = point(nameBox?.position);
    const nameMaxWidth = num(nameBox?.maxwidth) ?? reference.name.maxWidth;
    const nameCenter = name.x === undefined && nameBox?.maxwidth === undefined ? undefined : (name.x ?? reference.name.x) + nameMaxWidth / 2;

    const linkBegin = positions['link_begin'] ?? {};
    const linkEnd = positions['link_end'] ?? {};
    const parent = {
        x: shift(0, linkBegin.x, reference.linkBegin.x),
        y: shift(0, linkBegin.y, reference.linkBegin.y),
    };
    const child = {
        x: shift(0, linkEnd.x, reference.linkEnd.x),
        y: shift(0, linkEnd.y, reference.linkEnd.y),
    };
    const links = parent.x === 0 && parent.y === 0 && child.x === 0 && child.y === 0 ? undefined : { parent, child };

    const declaredCenter = positions['national_focus_center'];
    const center = declaredCenter ? { x: declaredCenter.x ?? 0, y: declaredCenter.y ?? 0 } : undefined;

    const exclusiveItem = findWindow(windows, 'national_focus_exclusive_item');
    const exclusiveOffset = positions['exclusive_offset'] ?? {};
    const exclusiveItemPosition = point(exclusiveItem?.position);
    const exclusiveOffsetY = shift(standard.exclusive.offsetY, exclusiveOffset.y, reference.exclusiveOffset.y) +
        shift(0, exclusiveItemPosition.y, reference.exclusiveItem.y);
    // The game has no documented rule for this, so it is read off its own numbers: against a 165px
    // focus centred at x=80, the link starts at the left focus plus `exclusive_offset.x` and ends at
    // the right focus plus `exclusive_offset_left.x`, both moved by the exclusive item's own x.
    // `exclusive_positioning` is not read.
    const exclusiveItemShiftX = shift(0, exclusiveItemPosition.x, reference.exclusiveItem.x);
    const exclusiveStartX = shift(standard.exclusive.startX, exclusiveOffset.x, reference.exclusiveOffset.x) + exclusiveItemShiftX;
    const exclusiveEndX = shift(standard.exclusive.endX, positions['exclusive_offset_left']?.x, reference.exclusiveOffsetLeftX) + exclusiveItemShiftX;
    const exclusiveIcon = (iconName: string) => byName(exclusiveItem?.icontype, iconName);
    const line = exclusiveIcon('link1');
    const left = exclusiveIcon('left');
    const mid = exclusiveIcon('mid');
    const right = exclusiveIcon('right');
    const defaults = defaultExclusiveLinkSprites;

    const linkWindow = findWindow(windows, 'national_focus_link');
    const linkPosition = point(linkWindow?.position);
    const linkSize = num(getWidth(linkWindow?.size));

    return {
        mode: 'gui',
        // `center` would stack every focus on one slot; the game's own file says `UP`.
        format: format === 'down' || format === 'left' || format === 'right' ? format : 'up',
        grid: { x: gridPosition.x ?? standard.grid.x, y: gridPosition.y ?? standard.grid.y },
        spacing: { x: spacing.x ?? standard.spacing.x, y: spacing.y ?? standard.spacing.y },
        item: {
            iconOffsetX: shift(standard.item.iconOffsetX, symbol.x, reference.symbol.x),
            iconOffsetY: shift(standard.item.iconOffsetY, symbol.y, reference.symbol.y),
            titlebarOffsetX: shift(standard.item.titlebarOffsetX, bg.x, reference.bg.x),
            titlebarTop: shift(standard.item.titlebarTop, bg.y, reference.bg.y),
            overlayOffsetX: shift(standard.item.overlayOffsetX, overlay.x, reference.overlay.x),
            overlayOffsetY: shift(standard.item.overlayOffsetY, overlay.y, reference.overlay.y),
            textOffsetX: shift(standard.item.textOffsetX, nameCenter, reference.name.x + reference.name.maxWidth / 2),
            textTop: shift(standard.item.textTop, name.y, reference.name.y),
            nameWidth: length(nameBox?.maxwidth) ?? standard.item.nameWidth,
        },
        ...(links ? { links } : {}),
        ...(center ? { center } : {}),
        exclusive: {
            offsetY: exclusiveOffsetY,
            startX: exclusiveStartX,
            endX: exclusiveEndX,
            sprites: {
                lineGfx: line?.spritetype ?? line?.quadtexturesprite ?? defaults.lineGfx,
                lineFrame: frameOf(line, defaults.lineFrame),
                leftGfx: left?.spritetype ?? left?.quadtexturesprite ?? defaults.leftGfx,
                leftFrame: frameOf(left, defaults.leftFrame),
                midGfx: mid?.spritetype ?? mid?.quadtexturesprite ?? defaults.midGfx,
                midFrame: frameOf(mid, defaults.midFrame),
                rightGfx: right?.spritetype ?? right?.quadtexturesprite ?? defaults.rightGfx,
                rightFrame: frameOf(right, defaults.rightFrame),
            },
        },
        prerequisiteLink: {
            size: linkSize !== undefined && linkSize > 0 ? linkSize : standard.prerequisiteLink.size,
            offset: {
                x: shift(0, linkPosition.x, reference.link.x),
                y: shift(0, linkPosition.y, reference.link.y),
            },
            sprites: focusLinkSprites(byName(linkWindow?.icontype, 'link')),
        },
        continuous: {
            width: length(continuousSize?.width) ?? standard.continuous.width,
            height: length(continuousSize?.height) ?? standard.continuous.height,
        },
    };
}

export function focusTreeGridBoxFor(layout: FocusTreeLayout): HOIPartial<GridBoxType> {
    return {
        position: { x: toNumberLike(layout.grid.x), y: toNumberLike(layout.grid.y) },
        format: toStringAsSymbolIgnoreCase(layout.format),
        size: { width: toNumberLike(layout.spacing.x), height: undefined },
        slotsize: { width: toNumberLike(layout.spacing.x), height: toNumberLike(layout.spacing.y) },
    } as HOIPartial<GridBoxType>;
}
