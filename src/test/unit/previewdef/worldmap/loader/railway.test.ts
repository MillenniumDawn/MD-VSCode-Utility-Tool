import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../../util/fileloader";
import { RailwayLoader } from "../../../../../previewdef/worldmap/loader/railway";
import type { Province, WorldMapWarning } from "../../../../../previewdef/worldmap/definitions";
import { LoaderSession } from "../../../../../util/loader/loader";

describe("previewdef/worldmap/loader railway", () => {
	afterEach(() => {
		mock.restoreAll();
	});

	async function loadWarnings(
		railwaysText: string,
		provinces: (Province | null | undefined)[],
	): Promise<WorldMapWarning[]> {
		const railways = Buffer.from(railwaysText);
		mock.method(
			fileloader,
			"readFileFromModOrHOI4",
			(async () => [railways, "/tmp/map/railways.txt"]) as never,
		);
		mock.method(
			fileloader,
			"hoiFileExpiryToken",
			(async () => "v1") as never,
		);
		const defaultMapLoader = {
			shouldReload: async () => false,
			load: async () => ({ result: { provinces }, warnings: [], dependencies: [] }),
		} as never;

		const result = await new RailwayLoader(defaultMapLoader).load(
			new LoaderSession(true),
		);
		return result.warnings;
	}

	it("uses railway IDs for missing-province and disconnected-hop warnings", async () => {
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		provinces[2] = { edges: [{ to: 404, type: "" }] } as unknown as Province;
		provinces[3] = { edges: [] } as unknown as Province;

		assert.deepStrictEqual(
			await loadWarnings("1 1 1\n1 3 404 2 3", provinces),
			[
				{
					source: [
						{ type: "railway", id: 1 },
						{ type: "province", id: 404, color: 0 },
					],
					text: "Province with id 404 doesn't exist.",
					relatedFiles: ["map/railways.txt"],
				},
				{
					source: [
						{ type: "railway", id: 1 },
						{ type: "province", id: 3, color: 0 },
						{ type: "province", id: 2, color: 0 },
					],
					text: "Province 3, 2 are not adjacent.",
					relatedFiles: ["map/railways.txt"],
				},
			],
		);
	});

	it("accepts a hop whose edge to the previous province is passable", async () => {
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		provinces[2] = { edges: [{ to: 1, type: "" }] } as unknown as Province;

		assert.deepStrictEqual(await loadWarnings("1 2 1 2", provinces), []);
	});

	it("rejects a hop whose only edge to the previous province is impassable", async () => {
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		provinces[2] = {
			edges: [{ to: 1, type: "impassable" }],
		} as unknown as Province;

		assert.deepStrictEqual(await loadWarnings("1 2 1 2", provinces), [
			{
				source: [
					{ type: "railway", id: 0 },
					{ type: "province", id: 2, color: 0 },
					{ type: "province", id: 1, color: 0 },
				],
				text: "Province 2, 1 are not adjacent.",
				relatedFiles: ["map/railways.txt"],
			},
		]);
	});

	it("rejects a hop with no edge to the previous province", async () => {
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		// 2 has an edge, but not to 1: the hop 1 -> 2 is missing its edge.
		provinces[2] = { edges: [{ to: 3, type: "" }] } as unknown as Province;
		provinces[3] = { edges: [{ to: 2, type: "" }] } as unknown as Province;

		assert.deepStrictEqual(await loadWarnings("1 2 1 2", provinces), [
			{
				source: [
					{ type: "railway", id: 0 },
					{ type: "province", id: 2, color: 0 },
					{ type: "province", id: 1, color: 0 },
				],
				text: "Province 2, 1 are not adjacent.",
				relatedFiles: ["map/railways.txt"],
			},
		]);
	});
});
