import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../../util/fileloader";
import { RailwayLoader } from "../../../../../previewdef/worldmap/loader/railway";
import type { Province } from "../../../../../previewdef/worldmap/definitions";
import { LoaderSession } from "../../../../../util/loader/loader";

describe("previewdef/worldmap/loader railway", () => {
	afterEach(() => {
		mock.restoreAll();
	});

	it("uses railway IDs for missing-province and disconnected-hop warnings", async () => {
		const railways = Buffer.from("1 1 1\n1 3 404 2 3");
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
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		provinces[2] = { edges: [{ to: 404, type: "" }] } as unknown as Province;
		provinces[3] = { edges: [] } as unknown as Province;
		const defaultMapLoader = {
			shouldReload: async () => false,
			load: async () => ({ result: { provinces }, warnings: [], dependencies: [] }),
		} as never;

		const result = await new RailwayLoader(defaultMapLoader).load(
			new LoaderSession(true),
		);

		assert.deepStrictEqual(result.warnings, [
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
		]);
	});
});
