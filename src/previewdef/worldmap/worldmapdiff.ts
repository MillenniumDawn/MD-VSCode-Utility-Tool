/**
 * What the identity cache can key on. A world map item list holds objects, and null or undefined
 * where the loader wrote nothing; a primitive has no identity to cache, so it never reaches here.
 */
export type MapItem = object | null | undefined;

export type ItemHasher = (item: MapItem) => string;

import { fnv1a32 } from "../../util/hash";
import { createTimeSlicer } from "../../util/common";

export function createItemHasher(serialize: (item: MapItem) => string = JSON.stringify): ItemHasher {
    const cache = new WeakMap<object, string>();
    return (item: MapItem): string => {
        if (item === undefined) {
            return 'u';
        }
        if (item === null) {
            return 'n';
        }

        const cached = cache.get(item);
        if (cached !== undefined) {
            return cached;
        }

        const serialized = serialize(item);
        // Combine two independent 32-bit FNV-1a hashes so a collision can't silently drop a real change.
        const hash = fnv1a32(serialized) + ':' + fnv1a32(serialized, 2654435761);
        cache.set(item, hash);
        return hash;
    };
}

export const defaultHashItem = createItemHasher();

export interface ItemRange {
    start: number;
    end: number;
}

// Serializing every province of a whole map takes a noticeable fraction of a second after a
// definition.csv edit, so the comparison gives the event loop a turn as it goes.
export async function diffItemList(
    list: readonly MapItem[],
    cachedList: readonly MapItem[],
    listStart: number,
    listEnd: number,
    hashItem: ItemHasher = defaultHashItem,
    changeMessagesCountLimit = 30,
    messageCountLimit = 300,
    checkpoint = createTimeSlicer(),
): Promise<ItemRange[] | undefined> {
    if (list === cachedList) {
        return [];
    }

    const ranges: ItemRange[] = [];
    let lastDifferenceStart: number | undefined = undefined;

    for (let i = listStart; i <= listEnd; i++) {
        await checkpoint();
        if (i === listEnd || hashItem(list[i]) === hashItem(cachedList[i])) {
            if (lastDifferenceStart !== undefined) {
                ranges.push({ start: lastDifferenceStart, end: i });
                if (ranges.length > changeMessagesCountLimit) {
                    return undefined;
                }
                lastDifferenceStart = undefined;
            }
        } else {
            if (lastDifferenceStart === undefined) {
                lastDifferenceStart = i;
            } else if (i - lastDifferenceStart >= messageCountLimit) {
                ranges.push({ start: lastDifferenceStart, end: i });
                if (ranges.length > changeMessagesCountLimit) {
                    return undefined;
                }
                lastDifferenceStart = i;
            }
        }
    }

    return ranges;
}
