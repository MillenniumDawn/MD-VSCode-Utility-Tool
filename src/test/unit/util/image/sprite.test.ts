import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { PNG } from "pngjs";
import zlib from "zlib";
import {
	Image,
	Sprite,
	CorneredTileSprite,
	effectiveFrameCount,
} from "../../../../util/image/sprite";
import { isUserError } from "../../dds";
import { makeZeroPng, pngHeader } from "../../png";

// A sprite only carries the path along, so any value stands in for it.
const texturePath = { path: "/gfx/interface/test.png" } as vscode.Uri;

function makeImage(width: number, height: number): Image {
	const png = new PNG({ width, height });
	png.data.fill(0x7f);
	return new Image(PNG.sync.write(png), width, height, texturePath);
}

function sum(images: Image[]): number {
	return images.reduce((total, image) => total + image.pngBuffer.length, 0);
}

describe("util/image/sprite retainedBytes", () => {
	it("weighs an image by its buffer until the data URI is materialized", () => {
		const image = makeImage(4, 4);
		assert.strictEqual(image.retainedBytes, image.pngBuffer.length);

		const uri = image.uri;
		assert.strictEqual(
			image.retainedBytes,
			image.pngBuffer.length + uri.length,
		);
		// Memoized: reading it again does not grow the weight.
		assert.strictEqual(image.uri, uri);
		assert.strictEqual(
			image.retainedBytes,
			image.pngBuffer.length + uri.length,
		);
	});

	it("does not count a single-frame sprite's image twice", () => {
		const image = makeImage(4, 4);
		const sprite = new Sprite("s", image, 1);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes);

		assert.strictEqual(sprite.frame(0), image);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes);
	});

	it("counts only the frames that were read, and nothing of the decoded strip", () => {
		const image = makeImage(8, 4);
		const sprite = new Sprite("s", image, 2);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes);

		const last = sprite.frame(1)!;
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes + last.retainedBytes);

		const first = sprite.frame(0)!;
		const uri = first.uri;
		assert.strictEqual(
			sprite.retainedBytes,
			image.retainedBytes + sum([first, last]) + uri.length,
		);
	});

	it("adds the nine tiles of a cornered tile sprite once they are cut", () => {
		const image = makeImage(12, 12);
		const sprite = new CorneredTileSprite(
			"s",
			image,
			1,
			{ x: 12, y: 12 },
			{ x: 2, y: 2 },
		);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes);

		const tiles = sprite.getTiles();
		assert.strictEqual(tiles.length, 9);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes + sum(tiles));

		// Cached: asking again does not add a second set.
		assert.strictEqual(sprite.getTiles(), tiles);
		assert.strictEqual(sprite.retainedBytes, image.retainedBytes + sum(tiles));
	});
});

describe("util/image/sprite frames", () => {
	// Each column carries its own x in the red channel, so a frame's pixels say where they came from.
	function makeColumnImage(width: number, height: number): Image {
		const png = new PNG({ width, height });
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const idx = (y * width + x) * 4;
				png.data[idx] = x;
				png.data[idx + 1] = 0;
				png.data[idx + 2] = 0;
				png.data[idx + 3] = 255;
			}
		}
		return new Image(PNG.sync.write(png), width, height, texturePath);
	}

	function columns(image: Image): number[] {
		const png = PNG.sync.read(image.pngBuffer);
		const result: number[] = [];
		for (let x = 0; x < png.width; x++) {
			result.push(png.data[x * 4]!);
		}
		return result;
	}

	afterEach(() => mock.restoreAll());

	// PNG.sync.write runs again for every fixture the helpers create, so the mock goes up only
	// after the sprite is built and the count is frame encodes only.
	function writeSpy(): { count(): number } {
		const write = mock.method(PNG.sync, "write");
		return { count: () => write.mock.callCount() };
	}

	it("encodes only the frame that was read", () => {
		const sprite = new Sprite("s", makeColumnImage(10, 2), 5);
		const writes = writeSpy();

		const first = sprite.frame(0);
		assert.strictEqual(first!.width, 2);
		assert.strictEqual(writes.count(), 1);

		// Reading the same frame again encodes nothing further.
		assert.strictEqual(sprite.frame(0), first);
		assert.strictEqual(writes.count(), 1);

		// A neighbouring frame is one encode of its own.
		assert.deepStrictEqual(columns(sprite.frame(1)!), [2, 3]);
		assert.strictEqual(writes.count(), 2);
	});

	it("serves adopted frames without decoding the strip", () => {
		const image = makeColumnImage(6, 2);
		const sprite = new Sprite("s", image, 3);
		const cut = [0, 1, 2].map((i) => new Sprite("t", image, 3).frame(i)!.pngBuffer);
		const read = mock.method(PNG.sync, "read");

		sprite.adoptFrames(cut);
		assert.strictEqual(sprite.frame(1)!.pngBuffer, cut[1]);
		assert.strictEqual(sprite.frame(1)!.width, 2);
		assert.strictEqual(read.mock.callCount(), 0);
	});

	it("ignores adopted frames that do not match its frame count", () => {
		const sprite = new Sprite("s", makeColumnImage(6, 2), 3);
		sprite.adoptFrames([Buffer.alloc(1)]);
		assert.deepStrictEqual(columns(sprite.frame(2)!), [4, 5]);
	});

	it("has no frame outside the strip or between two frames", () => {
		const sprite = new Sprite("s", makeColumnImage(10, 2), 5);
		for (const index of [-1, 5, 0.5, NaN]) {
			assert.strictEqual(sprite.frame(index), undefined, `frame ${index}`);
		}
	});

	it("floors the frame width when the texture does not divide evenly", () => {
		const sprite = new Sprite("s", makeColumnImage(10, 2), 3);
		assert.strictEqual(sprite.width, 3);
		assert.strictEqual(sprite.height, 2);

		assert.deepStrictEqual([0, 1, 2].map((i) => sprite.frame(i)!.width), [3, 3, 3]);
		assert.deepStrictEqual(columns(sprite.frame(1)!), [3, 4, 5]);
		assert.deepStrictEqual(columns(sprite.frame(2)!), [6, 7, 8]);
		assert.strictEqual(sprite.frame(3), undefined);
	});

	it("treats noofframes = 0 as a single frame", () => {
		const image = makeColumnImage(4, 2);
		const sprite = new Sprite("s", image, 0);
		assert.strictEqual(sprite.noOfFrames, 1);
		assert.strictEqual(sprite.width, 4);
		assert.strictEqual(sprite.frame(0), image);
		assert.strictEqual(sprite.frame(1), undefined);
	});

	it("caps noofframes at the texture width", () => {
		const sprite = new Sprite("s", makeColumnImage(4, 2), 20);
		assert.strictEqual(sprite.noOfFrames, 4);
		assert.strictEqual(sprite.width, 1);
		assert.deepStrictEqual(
			[0, 1, 2, 3].map((i) => columns(sprite.frame(i)!)),
			[[0], [1], [2], [3]],
		);
	});

	it("normalizes a degenerate frame count", () => {
		assert.strictEqual(effectiveFrameCount(NaN, 10), 1);
		assert.strictEqual(effectiveFrameCount(-3, 10), 1);
		assert.strictEqual(effectiveFrameCount(Infinity, 10), 1);
		assert.strictEqual(effectiveFrameCount(2.7, 10), 2);
		assert.strictEqual(effectiveFrameCount(5, 0), 1);
	});

	function tileSprite(image: Image, frames: number, border: number): CorneredTileSprite {
		return new CorneredTileSprite("s", image, frames, { x: image.width, y: image.height }, { x: border, y: border });
	}

	function sizes(tiles: Image[]): string[] {
		return tiles.map((tile) => `${tile.width}x${tile.height}`);
	}

	it("cuts a frame into corners, edges and a middle, row by row", () => {
		const tiles = tileSprite(makeColumnImage(8, 6), 1, 2).getTiles();
		assert.deepStrictEqual(sizes(tiles), ["2x2", "4x2", "2x2", "2x2", "4x2", "2x2", "2x2", "4x2", "2x2"]);
		assert.deepStrictEqual(tiles.slice(0, 3).map(columns), [[0, 1], [2, 3, 4, 5], [6, 7]]);
	});

	it("shrinks a border that would leave no middle", () => {
		assert.deepStrictEqual(
			sizes(tileSprite(makeColumnImage(6, 4), 1, 3).getTiles()).slice(0, 3),
			["2x1", "2x1", "2x1"],
		);
		// One pixel has no room for a border at all.
		assert.deepStrictEqual(
			sizes(tileSprite(makeColumnImage(1, 1), 1, 1).getTiles()),
			["0x0", "1x0", "0x0", "0x1", "1x1", "0x1", "0x0", "1x0", "0x0"],
		);
	});

	it("uses finite whole-pixel borders shared with the renderer", () => {
		const image = makeColumnImage(8, 6);
		for (const [input, expected, source] of [
			[-1, 0, 0], [0, 0, 0], [0.9, 0, 0], [1.9, 1, 1], [2, 2, 2],
			[3, 3, 2], [100, 100, 2], [NaN, 0, 0], [Infinity, 0, 0], [-Infinity, 0, 0],
		] as const) {
			const sprite = new CorneredTileSprite("s", image, 1, { x: 8, y: 6 }, { x: input, y: input });
			assert.strictEqual(sprite.borderSize.y, expected, `border ${input}`);
			const tiles = sprite.getTiles();
			assert.strictEqual(tiles[0]!.height, source, `border ${input}`);
			assert.ok(tiles.every(t => Number.isInteger(t.width) && t.width >= 0 && Number.isInteger(t.height) && t.height >= 0));
		}
		const framed = new CorneredTileSprite("s", image, 2, { x: 8, y: 6 }, { x: 4, y: 2 });
		assert.deepStrictEqual(framed.borderSize, { x: 4, y: 2 });
		assert.deepStrictEqual([framed.getTiles(1)[0]!.width, framed.getTiles(1)[0]!.height], [1, 2]);
	});

	it("cuts the tiles of the frame asked for, and of the first frame for one the sprite does not have", () => {
		const sprite = tileSprite(makeColumnImage(8, 4), 2, 1);
		const first = sprite.getTiles(0);
		assert.deepStrictEqual(columns(sprite.getTiles(1)[1]!), [5, 6]);
		assert.deepStrictEqual(columns(first[1]!), [1, 2]);
		for (const frame of [2, 7, -1]) {
			assert.strictEqual(sprite.getTiles(frame), first, `frame ${frame}`);
		}
		// Between two frames there is nothing to cut.
		assert.deepStrictEqual(sprite.getTiles(0.5), []);
	});
});

describe("util/image/sprite hostile texture", () => {
	afterEach(() => mock.restoreAll());

	const refused: [name: string, file: Buffer, message: RegExp][] = [
		[
			"an interlaced PNG that inflates past its header",
			makeZeroPng([pngHeader(16, 16, 1)], 8 * 1024 * 1024),
			/interlaced images are not supported/,
		],
		[
			"a PNG whose header is over the size limit",
			makeZeroPng([pngHeader(20000, 20000, 0)], 1024),
			/PNG image size 20000x20000 exceeds the supported maximum/,
		],
	];
	for (const [name, file, message] of refused) {
		it(`cuts no frame or tile from ${name}`, () => {
			const inflate = mock.method(zlib, "inflateSync");
			const image = new Image(file, 16, 16, texturePath);
			assert.throws(() => new Sprite("s", image, 2).frame(0), isUserError(message));
			const border = { x: 2, y: 2 };
			const tiles = new CorneredTileSprite("s", image, 1, { x: 16, y: 16 }, border);
			assert.throws(() => tiles.getTiles(), isUserError(message));
			assert.strictEqual(inflate.mock.callCount(), 0);
		});
	}
});
