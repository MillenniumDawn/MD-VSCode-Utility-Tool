import * as assert from 'assert';
import { mock } from 'node:test';
import { Point, ProvinceEdgeGraph, WorldMapWarning } from '../../../../../previewdef/worldmap/definitions';
import {
    ProvinceBmpLoader,
    concatEdges,
    fillEdges,
    getProvincesByPosition,
    validateProvince,
} from '../../../../../previewdef/worldmap/loader/provincebmp';
import * as fileloader from '../../../../../util/fileloader';
import { localize } from '../../../../../util/i18n';
import { LoaderSession } from '../../../../../util/loader/loader';

describe('worldmap/provincebmp ProvinceBmpLoader', () => {
    afterEach(() => {
        mock.restoreAll();
    });

    function mockProvinceFile() {
        // A 256x256 24-bit bitmap, red on the left half and blue on the right.
        const size = 256;
        const bytesPerRow = size * 3;
        const dataOffset = 54;
        const file = Buffer.alloc(dataOffset + bytesPerRow * size);
        file.write('BM', 0, 'ascii');
        file.writeUInt32LE(dataOffset, 10);
        file.writeUInt32LE(40, 14);
        file.writeUInt32LE(size, 18);
        file.writeUInt32LE(size, 22);
        file.writeUInt16LE(24, 28);
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                file.writeUIntLE(x < size / 2 ? 0x0000ff : 0xff0000, dataOffset + y * bytesPerRow + x * 3, 3);
            }
        }
        mock.method(fileloader, 'readFileFromModOrHOI4', (async () => [file, '/tmp/map/provinces.bmp']) as never);
        mock.method(fileloader, 'hoiFileExpiryToken', (async () => 'v1') as never);
        return size;
    }

    it('stops a cancelled border calculation without caching a partial map', async () => {
        mockProvinceFile();
        const loader = new ProvinceBmpLoader('map/provinces.bmp');
        let cancelled = false;
        loader.onProgress(message => {
            if (message === 'Calculating province edges...') {
                cancelled = true;
            }
        });
        await assert.rejects(loader.load(new LoaderSession(true, () => cancelled)), /Load session cancelled/);
        const { result } = await loader.load(new LoaderSession(false));
        assert.strictEqual(result.provinces.length, 2);
        assert.ok(result.provinces.every(p => p.edges.length > 0));
    });

    it('returns the province graph and not the per-pixel color array', async () => {
        const size = mockProvinceFile();
        const { result } = await new ProvinceBmpLoader('map/provinces.bmp').load(new LoaderSession(true));

        assert.strictEqual(result.width, size);
        assert.strictEqual(result.height, size);
        assert.deepStrictEqual(result.provinces.map(p => p.color).sort((a, b) => a - b), [0x0000ff, 0xff0000]);
        assert.strictEqual('colorByPosition' in result, false);
        assert.deepStrictEqual(result.colorToProvince[0x0000ff].coverZones, [
            { x: 0, y: 128, w: 128, h: 128 },
            { x: 0, y: 0, w: 128, h: 128 },
        ]);
    });
});

describe('worldmap/provincebmp getProvincesByPosition', () => {
    function bitmapWithDistinctColors(count: number) {
        const width = 512;
        const height = 256;
        const data = Buffer.alloc(width * height * 3);
        for (let i = 0; i < count; i++) {
            data.writeUIntLE(i, i * 3, 3);
        }
        return { width, height, bitsPerPixel: 24, bytesPerRow: width * 3, data };
    }

    it('lists each color once in the order read, and turns the bottom-up rows the right way up', async () => {
        // Quadrants, with the top-left color again at the bottom right, so a color comes back
        // after another one was read.
        const size = 256;
        const colorAt = (x: number, y: number) =>
            y < 128 ? (x < 128 ? 0x332211 : 0x665544) : (x < 128 ? 0x998877 : 0x332211);
        const data = Buffer.alloc(size * size * 3);
        const expected = new Uint32Array(size * size);
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const color = colorAt(x, y);
                data.writeUIntLE(color, ((size - 1 - y) * size + x) * 3, 3);
                expected[y * size + x] = color;
            }
        }

        const result = await getProvincesByPosition({ width: size, height: size, bitsPerPixel: 24, bytesPerRow: size * 3, data });
        assert.deepStrictEqual(result.colorByPosition, expected);
        assert.deepStrictEqual(result.provinces, [{ color: 0x998877 }, { color: 0x332211 }, { color: 0x665544 }]);
    });

    it('accepts the preview limit of distinct province colors', async () => {
        const result = await getProvincesByPosition(bitmapWithDistinctColors(65_536));
        assert.strictEqual(result.provinces.length, 65_536);
    });

    it('stops after finding more than the preview limit of distinct province colors', async () => {
        await assert.rejects(
            () => getProvincesByPosition(bitmapWithDistinctColors(65_537)),
            /more than 65536 distinct colors, exceeding the preview limit/,
        );
    });
});

function pt(x: number, y: number): Point {
    return { x, y };
}

function seg(x1: number, y1: number, x2: number, y2: number): [Point, Point] {
    return [pt(x1, y1), pt(x2, y2)];
}

// Build a fillEdges input from a height*width grid of colors (row-major, y*width+x).
function buildGrid(colors: number[][]): {
    provinces: { color: number }[];
    colorByPosition: Uint32Array;
    width: number;
    height: number;
} {
    const height = colors.length;
    const width = colors[0].length;
    const colorByPosition = new Uint32Array(width * height);
    const seenColors = new Set<number>();
    const provinces: { color: number }[] = [];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const color = colors[y][x];
            colorByPosition[y * width + x] = color;
            if (!seenColors.has(color)) {
                seenColors.add(color);
                provinces.push({ color });
            }
        }
    }
    return { provinces, colorByPosition, width, height };
}

function edgesOf(provinces: { color: number; edges: ProvinceEdgeGraph[] }[], color: number): ProvinceEdgeGraph[] {
    return provinces.find(p => p.color === color)!.edges;
}

describe('worldmap/provincebmp edge joining', function () {
    describe('concatEdges', function () {
        it('joins a shuffled unit square into a single closed path', function () {
            // Directed unit-square boundary segments, chained as a cycle, fed out of order.
            const edges: [Point, Point][] = [
                seg(1, 0, 1, 1),
                seg(0, 1, 0, 0),
                seg(0, 0, 1, 0),
                seg(1, 1, 0, 1),
            ];
            assert.deepStrictEqual(concatEdges(edges), [[
                pt(0, 1), pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1),
            ]]);
        });

        it('collapses collinear points on a 2x1 rectangle', function () {
            const edges: [Point, Point][] = [
                seg(0, 0, 1, 0),
                seg(1, 0, 2, 0),
                seg(2, 0, 2, 1),
                seg(2, 1, 1, 1),
                seg(1, 1, 0, 1),
                seg(0, 1, 0, 0),
            ];
            assert.deepStrictEqual(concatEdges(edges), [[
                pt(2, 1), pt(0, 1), pt(0, 0), pt(2, 0), pt(2, 1),
            ]]);
        });

        it('returns two paths for two disjoint loops fed in one call', function () {
            const edges: [Point, Point][] = [
                // square A at origin
                seg(0, 0, 1, 0),
                seg(1, 0, 1, 1),
                seg(1, 1, 0, 1),
                seg(0, 1, 0, 0),
                // square B far away
                seg(5, 5, 6, 5),
                seg(6, 5, 6, 6),
                seg(6, 6, 5, 6),
                seg(5, 6, 5, 5),
            ];
            assert.deepStrictEqual(concatEdges(edges), [
                [pt(1, 1), pt(0, 1), pt(0, 0), pt(1, 0), pt(1, 1)],
                [pt(6, 6), pt(5, 6), pt(5, 5), pt(6, 5), pt(6, 6)],
            ]);
        });

        it('returns an empty result for empty input', function () {
            assert.deepStrictEqual(concatEdges([]), []);
        });

        it('collapses an already-collinear open segment pair to its endpoints', function () {
            const edges: [Point, Point][] = [
                seg(0, 0, 1, 0),
                seg(1, 0, 2, 0),
            ];
            assert.deepStrictEqual(concatEdges(edges), [[pt(0, 0), pt(2, 0)]]);
        });

        it('joins at a shared corner through the lowest-index unused segment first', function () {
            // Two squares touching at (1, 1), so two segments start there and two end there.
            const edges: [Point, Point][] = [
                seg(1, 0, 1, 1),
                seg(1, 1, 2, 1),
                seg(1, 1, 0, 1),
                seg(0, 0, 1, 0),
                seg(2, 1, 2, 2),
                seg(0, 1, 0, 0),
                seg(2, 2, 1, 2),
                seg(1, 2, 1, 1),
            ];
            assert.deepStrictEqual(concatEdges(edges), [[
                pt(1, 2), pt(1, 1), pt(0, 1), pt(0, 0), pt(1, 0), pt(1, 1), pt(2, 1), pt(2, 2), pt(1, 2),
            ]]);
        });

        it('keeps points apart whose x and y would collide under a too-small key stride', function () {
            // With a stride of 3, (0, 3) and (1, 0) would share a key and the two segments
            // would wrongly chain into one path.
            const edges: [Point, Point][] = [
                seg(5, 5, 0, 3),
                seg(1, 0, 2, 0),
            ];
            assert.deepStrictEqual(concatEdges(edges), [
                [pt(5, 5), pt(0, 3)],
                [pt(1, 0), pt(2, 0)],
            ]);
        });
    });

    describe('fillEdges', function () {
        it('lets pending I/O run while tracing a single large province', async () => {
            let now = 0;
            const clock = mock.method(Date, 'now', () => now += 10);
            let serviced = false;
            let pending = setImmediate(() => {
                pending = setImmediate(() => { serviced = true; });
            });
            try {
                const result = await fillEdges([{ color: 0 }], new Uint32Array(256 * 256), 256, 256);
                assert.ok(serviced);
                assert.deepStrictEqual(result[0].edges, [
                    { toColor: -1, path: [[pt(0, 0), pt(256, 0)], [pt(256, 256), pt(0, 256)]] },
                ]);
            } finally {
                clearImmediate(pending);
                clock.mock.restore();
            }
        });

        it('preserves ordered paths around a loop and a disconnected region', async function () {
            const grid = buildGrid([
                [1, 1, 1, 2],
                [1, 2, 1, 2],
                [1, 1, 1, 2],
                [2, 2, 2, 2],
            ]);
            const provinces = await fillEdges(grid.provinces, grid.colorByPosition, grid.width, grid.height);
            assert.deepStrictEqual(edgesOf(provinces, 1), [
                { toColor: 2, path: [
                    [pt(3, 0), pt(3, 3), pt(0, 3), pt(0, 0)],
                    [pt(2, 2), pt(2, 1), pt(1, 1), pt(1, 2), pt(2, 2)],
                ] },
                { toColor: -1, path: [[pt(0, 0), pt(3, 0)]] },
            ]);
            assert.deepStrictEqual(edgesOf(provinces, 2), [
                { toColor: 1, path: [
                    [pt(0, 3), pt(3, 3), pt(3, 0)],
                    [pt(4, 0), pt(4, 3)],
                    [pt(2, 1), pt(2, 2), pt(1, 2), pt(1, 1), pt(2, 1)],
                ] },
                { toColor: -1, path: [[pt(3, 0), pt(4, 0)], [pt(4, 4), pt(0, 4)]] },
            ]);
        });

        // Horizontal wrap-around (cylinder map): the left column of A borders B, so
        // A<->B appears on both x=0 and x=2. Top/bottom border edges carry toColor -1.
        it('buckets edges by toColor for two provinces sharing a border', async function () {
            const A = 0xaa0000; // 11141120
            const B = 0x0000bb; // 187
            const grid = buildGrid([
                [A, A, B, B],
                [A, A, B, B],
            ]);
            const provinces = await fillEdges(grid.provinces, grid.colorByPosition, grid.width, grid.height);

            assert.deepStrictEqual(edgesOf(provinces, A), [
                { toColor: B, path: [[pt(0, 2), pt(0, 0)], [pt(2, 0), pt(2, 2)]] },
                { toColor: -1, path: [[pt(0, 0), pt(2, 0)], [pt(2, 2), pt(0, 2)]] },
            ]);
            assert.deepStrictEqual(edgesOf(provinces, B), [
                { toColor: A, path: [[pt(2, 2), pt(2, 0)], [pt(4, 0), pt(4, 2)]] },
                { toColor: -1, path: [[pt(2, 0), pt(4, 0)], [pt(4, 2), pt(2, 2)]] },
            ]);
        });

        it('produces full toColor-bucketed edge sets for a 3-province grid', async function () {
            const A = 0x111111; // 1118481
            const B = 0x222222; // 2236962
            const C = 0x333333; // 3355443
            const grid = buildGrid([
                [A, A, B, B],
                [A, A, B, B],
                [C, C, C, C],
                [C, C, C, C],
            ]);
            const provinces = await fillEdges(grid.provinces, grid.colorByPosition, grid.width, grid.height);

            assert.deepStrictEqual(edgesOf(provinces, A), [
                { toColor: B, path: [[pt(0, 2), pt(0, 0)], [pt(2, 0), pt(2, 2)]] },
                { toColor: C, path: [[pt(2, 2), pt(0, 2)]] },
                { toColor: -1, path: [[pt(0, 0), pt(2, 0)]] },
            ]);
            assert.deepStrictEqual(edgesOf(provinces, B), [
                { toColor: A, path: [[pt(2, 2), pt(2, 0)], [pt(4, 0), pt(4, 2)]] },
                { toColor: C, path: [[pt(4, 2), pt(2, 2)]] },
                { toColor: -1, path: [[pt(2, 0), pt(4, 0)]] },
            ]);
            assert.deepStrictEqual(edgesOf(provinces, C), [
                { toColor: A, path: [[pt(0, 2), pt(2, 2)]] },
                { toColor: B, path: [[pt(2, 2), pt(4, 2)]] },
                { toColor: -1, path: [[pt(4, 4), pt(0, 4)]] },
            ]);
        });

        // Reference matching the pre-optimization implementation: a [color, [Point, Point]]
        // tuple per boundary side, grouped per neighbour, joined on "x,y" string keys with a
        // linear scan. The numeric version must produce identical edge sets.
        function fillEdgesReference(colors: number[][]): { color: number; edges: ProvinceEdgeGraph[] }[] {
            const grid = buildGrid(colors);
            const { colorByPosition, width, height } = grid;
            const offsets = [[[0, 1], [0, 0]], [[0, 0], [1, 0]], [[1, 0], [1, 1]], [[1, 1], [0, 1]]];
            const provinces = grid.provinces.map(p => ({ ...p, edges: [] as ProvinceEdgeGraph[] }));
            const accessed = new Uint8Array(colorByPosition.length);
            const concat = (edges: [Point, Point][]): Point[][] => {
                const key = (p: Point) => `${p.x},${p.y}`;
                const used = edges.map(() => false);
                const result: Point[][] = [];
                for (let i = 0; i < edges.length; i++) {
                    if (used[i]) {
                        continue;
                    }
                    used[i] = true;
                    const points = [...edges[i]];
                    let found = true;
                    while (found) {
                        found = false;
                        const h = edges.findIndex((e, k) => !used[k] && key(e[1]) === key(points[0]));
                        if (h !== -1) {
                            used[h] = found = true;
                            points.unshift(edges[h][0]);
                        }
                        const t = edges.findIndex((e, k) => !used[k] && key(e[0]) === key(points[points.length - 1]));
                        if (t !== -1) {
                            used[t] = found = true;
                            points.push(edges[t][1]);
                        }
                    }
                    const kept: Point[] = [];
                    let last = points[0];
                    for (const p of points) {
                        if (kept.length < 2) {
                            kept.push(p);
                        } else if (p.x === last.x || p.y === last.y) {
                            kept[kept.length - 1] = p;
                        } else {
                            last = kept[kept.length - 1];
                            kept.push(p);
                        }
                    }
                    result.push(kept);
                }
                return result;
            };
            for (let start = 0; start < colorByPosition.length; start++) {
                if (accessed[start]) {
                    continue;
                }
                const color = colorByPosition[start];
                const byNeighbour: Record<number, [Point, Point][]> = {};
                const stack = [start];
                while (stack.length > 0) {
                    const index = stack.pop()!;
                    if (accessed[index]) {
                        continue;
                    }
                    const x = index % width;
                    const y = Math.floor(index / width);
                    const adjacent = [
                        x === 0 ? index + width - 1 : index - 1,
                        index - width,
                        x === width - 1 ? index - width + 1 : index + 1,
                        y === height - 1 ? -1 : index + width,
                    ];
                    adjacent.forEach((a, i) => {
                        const neighbour = a < 0 ? -1 : colorByPosition[a];
                        if (neighbour === color) {
                            stack.push(a);
                            return;
                        }
                        const line = offsets[i].map(([dx, dy]) => pt(x + dx, y + dy)) as [Point, Point];
                        (byNeighbour[neighbour] ??= []).push(line);
                    });
                    accessed[index] = 1;
                }
                const province = provinces.find(p => p.color === color)!;
                for (const [neighbour, lines] of Object.entries(byNeighbour)) {
                    const toColor = parseInt(neighbour);
                    let edgeSet = province.edges.find(e => e.toColor === toColor);
                    if (edgeSet === undefined) {
                        province.edges.push(edgeSet = { toColor, path: [] });
                    }
                    edgeSet.path.push(...concat(lines));
                }
            }
            return provinces;
        }

        // Irregular blobs: diagonal bands broken up by a second frequency, so borders are ragged,
        // provinces wrap across the left/right seam, and some touch the top and bottom rows.
        function raggedColors(width: number, height: number): number[][] {
            return Array.from({ length: height }, (_, y) =>
                Array.from({ length: width }, (_, x) =>
                    1 + ((Math.floor((x + y * 2) / 5) + Math.floor((x * 3 + y) / 7)) % 6)));
        }

        for (const [width, height] of [[23, 11], [6, 19], [2, 9], [17, 1]]) {
            it(`matches the reference on a ragged ${width}x${height} grid`, async function () {
                const colors = raggedColors(width, height);
                const grid = buildGrid(colors);
                const provinces = await fillEdges(grid.provinces, grid.colorByPosition, grid.width, grid.height);
                assert.deepStrictEqual(provinces, fillEdgesReference(colors));
            });
        }

        it('matches the reference where a province touches itself at a corner', async function () {
            // The two B pixels meet only diagonally, so A's border to B passes through (1, 2) twice.
            const A = 1, B = 2;
            const colors = [
                [A, A, A],
                [A, B, A],
                [B, A, A],
            ];
            const grid = buildGrid(colors);
            const provinces = await fillEdges(grid.provinces, grid.colorByPosition, grid.width, grid.height);
            assert.deepStrictEqual(provinces, fillEdgesReference(colors));
        });
    });
});

describe('worldmap/provincebmp X-crossing validation', function () {
    // Naive reference matching the pre-optimization implementation (per-pixel
    // 4-element array + forEach + filter). The de-closured validateProvince must
    // produce byte-identical warnings for the same input.
    function validateProvinceReference(colorByPosition: Uint32Array, width: number, height: number, file: string): WorldMapWarning[] {
        const warnings: WorldMapWarning[] = [];
        const i: number[] = new Array(4);
        for (let y = 1, y0 = width, index = width; y < height; y++, y0 += width) {
            for (let x = 0; x < width; x++, index++) {
                i[0] = index;
                i[1] = index + (x === width - 1 ? -width : 0) + 1;
                i[2] = i[0] - width;
                i[3] = i[1] - width;
                i.forEach((v, i0) => {
                    i[i0] = colorByPosition[v];
                });
                if (i[0] !== i[1] && i[0] !== i[2] && i[0] !== i[3] && i[1] !== i[2] && i[1] !== i[3] && i[2] !== i[3]) {
                    const colors = i.filter((v, i, a) => a.indexOf(v) === i);
                    warnings.push({
                        source: colors.map(color => ({ color, id: -1, type: 'province' })),
                        relatedFiles: [file],
                        text: localize('worldmap.warnings.xcrossing', 'Map invalid X crossing at: ({0}, {1}).', x, y - 1),
                    });
                }
            }
        }
        return warnings;
    }

    async function run(colors: number[][], file = 'map/provinces.bmp'): Promise<WorldMapWarning[]> {
        const grid = buildGrid(colors);
        const warnings: WorldMapWarning[] = [];
        await validateProvince(grid.colorByPosition, grid.width, grid.height, file, warnings);
        return warnings;
    }

    // bg is uniform; A/B over C/D form a single 2x2 block of four distinct colors.
    const bg = 1, A = 10, B = 11, C = 12, D = 13;

    it('matches the reference on an interior X-crossing plus uniform pixels', async function () {
        const colors = [
            [bg, A, B, bg],
            [bg, C, D, bg],
            [bg, bg, bg, bg],
            [bg, bg, bg, bg],
        ];
        const grid = buildGrid(colors);
        assert.deepStrictEqual(await run(colors), validateProvinceReference(grid.colorByPosition, grid.width, grid.height, 'map/provinces.bmp'));
    });

    it('matches the reference on a wrap-around X-crossing at the last column', async function () {
        // Column x=3 wraps to x=0: the four corner colors W/X/Y/Z are all distinct.
        const W = 20, X = 21, Y = 22, Z = 23;
        const colors = [
            [W, bg, bg, X],
            [Y, bg, bg, Z],
        ];
        const grid = buildGrid(colors);
        assert.deepStrictEqual(await run(colors), validateProvinceReference(grid.colorByPosition, grid.width, grid.height, 'map/provinces.bmp'));
    });

    it('produces exactly one warning with the expected source and coords for a lone crossing', async function () {
        const warnings = await run([
            [bg, A, B, bg],
            [bg, C, D, bg],
            [bg, bg, bg, bg],
            [bg, bg, bg, bg],
        ]);
        assert.deepStrictEqual(warnings, [{
            source: [C, D, A, B].map(color => ({ color, id: -1, type: 'province' })),
            relatedFiles: ['map/provinces.bmp'],
            text: 'Map invalid X crossing at: (1, 0).',
        }]);
    });
});
