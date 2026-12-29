import groupBy from 'lodash/groupBy';
import type { Format } from '../../hoiformat/gui';
import type { GridBoxItem } from './gridboxcommon';

// The clear space between two neighboring names that both take all the room they are given.
const nameGap = 6;
// The most columns a name spreads over, however far away the next item on its row is.
const maxNameColumns = 3;

/**
 * Sets how wide each item's name may be, from the distance to the nearest other column holding an
 * item on the same row of the screen. A name is centered on its item, so two that both keep to this
 * cannot meet. Items sharing a cell are drawn on top of each other whatever their width.
 */
export function applyNameWidths(items: GridBoxItem[], format: Format['_name'], columnWidth: number): void {
    // A tree growing left or right has its grid turned, so a row on screen is one gridX.
    const sideways = format === 'left' || format === 'right';
    const rowOf = (item: GridBoxItem) => sideways ? item.gridX : item.gridY;
    const columnOf = (item: GridBoxItem) => sideways ? item.gridY : item.gridX;

    for (const row of Object.values(groupBy(items, rowOf))) {
        const columns = [...new Set(row.map(columnOf))].sort((a, b) => a - b);
        const room = new Map(columns.map((column, i) => [column, Math.min(
            maxNameColumns,
            column - (columns[i - 1] ?? -Infinity),
            (columns[i + 1] ?? Infinity) - column,
        )]));
        for (const item of row) {
            item.nameWidth = room.get(columnOf(item))! * columnWidth - nameGap;
        }
    }
}
