import * as assert from 'assert';
import isEqual from 'lodash/isEqual';
import { createItemHasher, diffItemList, defaultHashItem, type MapItem } from '../../../../previewdef/worldmap/worldmapdiff';

function buildProvince(id: number, pathPoints: number): any {
    return {
        id,
        color: id * 7,
        coverZones: [id, id + 1, 10, 10],
        edges: [
            {
                to: id + 1,
                type: 'land',
                path: Array.from({ length: pathPoints }, (_, i) => ({ x: i, y: i * 2 })),
            },
        ],
    };
}

function oldIsEqualDiff(list: unknown[], cachedList: unknown[], listStart: number, listEnd: number): { start: number, end: number }[] | undefined {
    const changeMessagesCountLimit = 30;
    const messageCountLimit = 300;
    const ranges: { start: number, end: number }[] = [];

    let lastDifferenceStart: number | undefined = undefined;
    for (let i = listStart; i <= listEnd; i++) {
        if (i === listEnd || isEqual(list[i], cachedList[i])) {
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

describe('previewdef/worldmap/worldmapdiff', () => {
    describe('JSON.stringify determinism', () => {
        it('serializes structurally identical items built independently to the same string', () => {
            const a = buildProvince(5, 20);
            const b = buildProvince(5, 20);
            assert.notStrictEqual(a, b);
            assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
        });

        it('serializes items with different content to different strings', () => {
            const a = buildProvince(5, 20);
            const b = buildProvince(5, 21);
            assert.notStrictEqual(JSON.stringify(a), JSON.stringify(b));
        });
    });

    describe('createItemHasher', () => {
        it('returns the same hash for undefined and for null, but distinguishes them', () => {
            const hash = createItemHasher();
            assert.strictEqual(hash(undefined), hash(undefined));
            assert.strictEqual(hash(null), hash(null));
            assert.notStrictEqual(hash(undefined), hash(null));
        });

        it('hashes structurally equal but distinct objects to the same value', () => {
            const hash = createItemHasher();
            const a = buildProvince(1, 5);
            const b = buildProvince(1, 5);
            assert.strictEqual(hash(a), hash(b));
        });

        it('hashes different content to different values', () => {
            const hash = createItemHasher();
            const a = buildProvince(1, 5);
            const b = buildProvince(1, 6);
            assert.notStrictEqual(hash(a), hash(b));
        });

        it('memoizes per object identity and does not re-serialize on repeated calls', () => {
            let callCount = 0;
            const countingSerialize = (item: unknown) => {
                callCount++;
                return JSON.stringify(item);
            };
            const hash = createItemHasher(countingSerialize);
            const item = buildProvince(1, 5);

            hash(item);
            assert.strictEqual(callCount, 1);

            hash(item);
            hash(item);
            assert.strictEqual(callCount, 1);
        });
    });

    describe('diffItemList', () => {
        it('produces no ranges for identical maps', async () => {
            const list = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];
            const cachedList = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];
            const ranges = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(ranges, []);
        });

        it('does not diff at all when list and cachedList are the same reference', async () => {
            const list = [buildProvince(1, 3)];
            let calls = 0;
            const countingHash = (item: MapItem) => {
                calls++;
                return defaultHashItem(item);
            };
            const ranges = await diffItemList(list, list, 0, list.length, countingHash);
            assert.deepStrictEqual(ranges, []);
            assert.strictEqual(calls, 0);
        });

        it('matches the old isEqual-based diff for a single changed item', async () => {
            const list = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];
            const cachedList = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];
            list[1] = buildProvince(2, 99);

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
            assert.deepStrictEqual(actual, [{ start: 1, end: 2 }]);
        });

        it('matches the old isEqual-based diff across several scattered changes', async () => {
            const list = Array.from({ length: 20 }, (_, i) => buildProvince(i, 3));
            const cachedList = Array.from({ length: 20 }, (_, i) => buildProvince(i, 3));
            list[2] = buildProvince(2, 42);
            list[3] = buildProvince(3, 42);
            list[10] = buildProvince(10, 42);

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
            assert.deepStrictEqual(actual, [{ start: 2, end: 4 }, { start: 10, end: 11 }]);
        });

        it('does not re-hash unchanged items already hashed by an earlier diff call', async () => {
            let calls = 0;
            const countingSerialize = (item: unknown) => {
                calls++;
                return JSON.stringify(item);
            };
            const hash = createItemHasher(countingSerialize);

            const unchangedA = buildProvince(1, 3);
            const unchangedB = buildProvince(2, 3);
            const oldList = [unchangedA, unchangedB, buildProvince(3, 3)];
            const newList = [unchangedA, unchangedB, buildProvince(3, 4)];

            await diffItemList(newList, oldList, 0, newList.length, hash);
            const callsAfterFirstDiff = calls;

            const newerList = [unchangedA, unchangedB, buildProvince(3, 5)];
            await diffItemList(newerList, newList, 0, newerList.length, hash);

            // unchangedA/unchangedB are the same object references as before: no extra serialize calls for them.
            assert.strictEqual(calls, callsAfterFirstDiff + 1);
        });

        it('treats undefined entries the same as the old isEqual implementation', async () => {
            const list = [buildProvince(1, 3), undefined, buildProvince(3, 3)];
            const cachedList = [buildProvince(1, 3), undefined, buildProvince(3, 3)];

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
            assert.deepStrictEqual(actual, []);
        });

        it('treats null entries as distinct from undefined entries, matching the old implementation', async () => {
            const list = [buildProvince(1, 3), null, buildProvince(3, 3)];
            const cachedList = [buildProvince(1, 3), undefined, buildProvince(3, 3)];

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
            assert.deepStrictEqual(actual, [{ start: 1, end: 2 }]);
        });

        it('matches the old implementation when list length grows', async () => {
            const cachedList = [buildProvince(1, 3), buildProvince(2, 3)];
            const list = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
            assert.deepStrictEqual(actual, [{ start: 2, end: 3 }]);
        });

        it('matches the old implementation when list length shrinks', async () => {
            const cachedList = [buildProvince(1, 3), buildProvince(2, 3), buildProvince(3, 3)];
            const list = [buildProvince(1, 3), buildProvince(2, 3)];

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(actual, expected);
        });

        it('returns undefined once the change range count exceeds the limit, like the old implementation', async () => {
            const length = 200;
            const list = Array.from({ length }, (_, i) => buildProvince(i, 1));
            const cachedList = Array.from({ length }, (_, i) => buildProvince(i, 1));
            // Force every other item to differ so each change is its own 1-item range, well past the 30 range limit.
            for (let i = 0; i < length; i += 2) {
                list[i] = buildProvince(i, 2);
            }

            const expected = oldIsEqualDiff(list, cachedList, 0, list.length);
            const actual = await diffItemList(list, cachedList, 0, list.length);
            assert.strictEqual(expected, undefined);
            assert.strictEqual(actual, undefined);
        });

        it('honors an explicit changeMessagesCountLimit, e.g. the remaining budget after earlier calls filled part of it', async () => {
            // Three isolated single-item changes -> three separate ranges.
            const list = [buildProvince(0, 1), buildProvince(1, 1), buildProvince(2, 1), buildProvince(3, 1), buildProvince(4, 1)];
            const cachedList = [buildProvince(0, 1), buildProvince(1, 1), buildProvince(2, 1), buildProvince(3, 1), buildProvince(4, 1)];
            list[0] = buildProvince(0, 2);
            list[2] = buildProvince(2, 2);
            list[4] = buildProvince(4, 2);

            const full = await diffItemList(list, cachedList, 0, list.length);
            assert.deepStrictEqual(full, [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }]);

            assert.strictEqual(await diffItemList(list, cachedList, 0, list.length, defaultHashItem, 0), undefined);
            assert.strictEqual(await diffItemList(list, cachedList, 0, list.length, defaultHashItem, 2), undefined);
            assert.deepStrictEqual(await diffItemList(list, cachedList, 0, list.length, defaultHashItem, 3), full);
            assert.deepStrictEqual(await diffItemList(list, cachedList, 0, list.length, defaultHashItem, 4), full);
        });

        it('cuts one long run of changes into ranges no longer than a message may carry', async () => {
            const length = 650;
            const list = Array.from({ length }, (_, i) => buildProvince(i, 2));
            const cachedList = Array.from({ length }, (_, i) => buildProvince(i, 1));

            const actual = await diffItemList(list, cachedList, 0, length);
            assert.deepStrictEqual(actual, [{ start: 0, end: 300 }, { start: 300, end: 600 }, { start: 600, end: 650 }]);
            assert.deepStrictEqual(actual, oldIsEqualDiff(list, cachedList, 0, length));
        });

        it('counts the pieces of a long run against the range limit', async () => {
            const list = Array.from({ length: 5 }, (_, i) => buildProvince(i, 2));
            const cachedList = Array.from({ length: 5 }, (_, i) => buildProvince(i, 1));

            assert.deepStrictEqual(
                await diffItemList(list, cachedList, 0, 5, defaultHashItem, 3, 2),
                [{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 5 }],
            );
            assert.strictEqual(await diffItemList(list, cachedList, 0, 5, defaultHashItem, 1, 2), undefined);
        });
    });

    describe('map item contract', async () => {
        it('accepts an object, null and undefined entry', async () => {
            const list: readonly MapItem[] = [buildProvince(1, 3), null, undefined];
            const cachedList: readonly MapItem[] = [buildProvince(1, 3), null, undefined];

            assert.deepStrictEqual(await diffItemList(list, cachedList, 0, list.length), []);
        });

        it('lets a timer run while it compares a long list', async () => {
            const list = Array.from({ length: 40 }, (_, i) => buildProvince(i, 2));
            const cachedList = Array.from({ length: 40 }, (_, i) => buildProvince(i, 1));
            const slowHash = (item: MapItem) => {
                const until = Date.now() + 1;
                while (Date.now() < until) { /* stands in for serializing a large province */ }
                return defaultHashItem(item);
            };
            let timerRan = false;
            setTimeout(() => { timerRan = true; }, 0);
            const ranges = await diffItemList(list, cachedList, 0, list.length, slowHash);
            assert.deepStrictEqual(ranges, [{ start: 0, end: 40 }]);
            assert.strictEqual(timerRan, true);
        });

        it('rejects a primitive at the type level', () => {
            // A primitive has no identity for the WeakMap to key on, so it is not a map item. Nothing
            // here runs: the calls exist so the compiled test project fails with an unused
            // `@ts-expect-error` if the hasher and the diff ever widen back to `unknown`.
            const primitiveCalls = () => {
                // @ts-expect-error a number has no identity for the hasher's cache
                defaultHashItem(7);
                // @ts-expect-error a string has no identity for the hasher's cache
                createItemHasher()('province');
                // @ts-expect-error a string list is not a list of map items
                void diffItemList(['province'], ['province'], 0, 1);
            };

            assert.strictEqual(typeof primitiveCalls, 'function');
        });
    });
});
