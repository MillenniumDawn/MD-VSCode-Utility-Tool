import * as assert from "assert";
import { computeStaleFiles } from "../../../util/indexCache";

interface TestManifest {
	version: number;
	entries: { filePath: string; mtime: number }[];
}

// The implementation before #881, kept here so the differential test compares the shipped code
// against what actually shipped rather than against a description of it. It copied every key of
// the mtime map into a second Set and answered both questions from that Set.
function computeStaleFilesBefore881(manifest: TestManifest, currentMtimes: Map<string, number>) {
	const cachedPaths = new Set(manifest.entries.map(e => e.filePath));
	const currentPaths = new Set(currentMtimes.keys());

	const stale: string[] = [];
	const removed: string[] = [];
	const added: string[] = [];

	for (const entry of manifest.entries) {
		if (!currentPaths.has(entry.filePath)) {
			removed.push(entry.filePath);
		} else {
			const currentMtime = currentMtimes.get(entry.filePath)!;
			if (currentMtime !== entry.mtime) {
				stale.push(entry.filePath);
			}
		}
	}

	for (const filePath of currentPaths) {
		if (!cachedPaths.has(filePath)) {
			added.push(filePath);
		}
	}

	return { stale, removed, added };
}

const PATHS = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "f.txt", "g.txt", "h.txt"];

// A path's own position decides its fate, so every generated case lands two files in each list:
// 0 unchanged, 1 only in the listing (added), 2 only in the manifest (removed), 3 in both at a
// moved mtime (stale).
const isCached = (index: number) => index % 4 !== 1;
const isListed = (index: number) => index % 4 !== 2;
const listingMtime = (index: number) => index % 4 === 3 ? 200 : 100;

function rotated<T>(values: T[], rotation: number, reversed: boolean) {
	const turned = values.map((_, i) => values[(i + rotation) % values.length]);
	return reversed ? turned.reverse() : turned;
}

// The two sides are ordered independently: stale and removed follow the manifest's order, added
// follows the map's insertion order, and neither of those orders is the other's.
const orderings: [number, boolean][] = [[0, false], [1, true], [3, false], [6, true]];

describe("util/indexCache computeStaleFiles", () => {
	for (const [manifestRotation, manifestReversed] of orderings) {
		for (const [mapRotation, mapReversed] of orderings) {
			it(`agrees with the pre-#881 implementation at manifest rotation ${manifestRotation}${manifestReversed ? " reversed" : ""} and mtime map rotation ${mapRotation}${mapReversed ? " reversed" : ""}`, () => {
				const cached = rotated(PATHS.filter((_, i) => isCached(i)), manifestRotation, manifestReversed);
				const listed = rotated(PATHS.filter((_, i) => isListed(i)), mapRotation, mapReversed);

				const manifest: TestManifest = {
					version: 1,
					entries: cached.map(filePath => ({ filePath, mtime: 100 })),
				};
				const mtimes = new Map(listed.map(filePath => [
					filePath,
					listingMtime(PATHS.indexOf(filePath)),
				]));

				const result = computeStaleFiles(manifest, mtimes);

				assert.deepStrictEqual(result, computeStaleFilesBefore881(manifest, mtimes));
				for (const [list, filePaths] of Object.entries(result)) {
					assert.ok(filePaths.length > 0, `${list} is empty: ${JSON.stringify(result)}`);
				}
			});
		}
	}
});
