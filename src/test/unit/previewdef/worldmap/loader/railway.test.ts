import * as assert from "assert";
import { mock } from "node:test";
import * as fileloader from "../../../../../util/fileloader";
import { RailwayLoader, SupplyNodeLoader } from "../../../../../previewdef/worldmap/loader/railway";
import type { Province, WorldMapWarning } from "../../../../../previewdef/worldmap/definitions";
import { LoaderSession } from "../../../../../util/loader/loader";

describe("previewdef/worldmap/loader railway", () => {
	afterEach(() => {
		mock.restoreAll();
	});

	async function load<L extends RailwayLoader | SupplyNodeLoader>(
		Loader: new (defaultMapLoader: never) => L,
		text: string,
		provinces: (Province | null | undefined)[],
	): Promise<Awaited<ReturnType<L["load"]>>> {
		mock.method(
			fileloader,
			"readFileFromModOrHOI4",
			(async (file: string) => [Buffer.from(text), `/tmp/${file}`]) as never,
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

		return await new Loader(defaultMapLoader).load(new LoaderSession(true)) as Awaited<ReturnType<L["load"]>>;
	}

	async function loadWarnings(
		railwaysText: string,
		provinces: (Province | null | undefined)[],
	): Promise<WorldMapWarning[]> {
		return (await load(RailwayLoader, railwaysText, provinces)).warnings;
	}

	describe("line format", () => {
		const provinces = [] as (Province | null | undefined)[];
		provinces[1] = { edges: [] } as unknown as Province;
		provinces[2] = { edges: [{ to: 1, type: "" }] } as unknown as Province;

		function skipped(file: string, line: number, text: string): WorldMapWarning {
			return {
				source: [],
				relatedFiles: [file],
				text: `Line ${line} is malformed and was skipped: "${text}"`,
			};
		}

		// Every case sits between two good lines, so a skipped one must not cost its neighbors.
		const railwayCases: [string, string, { level: number; provinces: number[] }[], string?][] = [
			["a clean line", "2 2 1 2", [{ level: 2, provinces: [1, 2] }]],
			["a trailing space, as Kaiserreich writes them", "2 2 1 2 ", [{ level: 2, provinces: [1, 2] }]],
			["tabs and leading space", "\t2\t2 1  2", [{ level: 2, provinces: [1, 2] }]],
			["a commented-out railway, as in the base game", "#2 2 1 2", []],
			["a comment after the numbers", "2 2 1 2 # main line", [{ level: 2, provinces: [1, 2] }]],
			["a blank line", "  ", []],
			["a line with no provinces", "1 1 ", [], "1 1"],
			["a level that is only partly a number", "2x 1 1", [], "2x 1 1"],
			["a province that is only partly a number", "1 2 1 2x", [], "1 2 1 2x"],
			["a negative number", "1 1 -1", [], "1 1 -1"],
		];
		for (const [name, line, expected, warned] of railwayCases) {
			it(`reads a railways.txt with ${name}`, async () => {
				const good = { level: 1, provinces: [1] };
				const { result, warnings } = await load(RailwayLoader, `1 1 1\r\n${line}\r\n1 1 1\r\n`, provinces);

				assert.deepStrictEqual(result.railways, [good, ...expected, good]);
				assert.deepStrictEqual(warnings, warned === undefined ? [] : [skipped("map/railways.txt", 2, warned)]);
			});
		}

		it("keeps a railway with fewer provinces than it counts, and names the line", async () => {
			const { result, warnings } = await load(RailwayLoader, "1 3 1 2", provinces);

			assert.deepStrictEqual(result.railways, [{ level: 1, provinces: [1, 2] }]);
			assert.deepStrictEqual(warnings.map((w) => w.text), ["Not enough provinces in railway: 1,3,1,2"]);
		});

		it("numbers a railway by its place among the ones it kept", async () => {
			const { warnings } = await load(RailwayLoader, "# header\n2x 1 1\n1 1 404", provinces);

			assert.deepStrictEqual(warnings.map((w) => w.source), [
				[],
				[{ type: "railway", id: 0 }, { type: "province", id: 404, color: 0 }],
			]);
		});

		const nodeCases: [string, string, { level: number; province: number }[], string?][] = [
			["a clean line", "1 2", [{ level: 1, province: 2 }]],
			["a trailing space", "1 2 ", [{ level: 1, province: 2 }]],
			["a comment", "# 1 2", []],
			["a line cut short", "1 ", [], "1"],
			["a level that is only partly a number", "2x 1", [], "2x 1"],
			["a province that is only partly a number", "1 2x", [], "1 2x"],
		];
		for (const [name, line, expected, warned] of nodeCases) {
			it(`reads a supply_nodes.txt with ${name}`, async () => {
				const good = { level: 1, province: 1 };
				const { result, warnings } = await load(SupplyNodeLoader, `1 1\n${line}\n1 1\n`, provinces);

				assert.deepStrictEqual(result.supplyNodes, [good, ...expected, good]);
				assert.deepStrictEqual(warnings, warned === undefined ? [] : [skipped("map/supply_nodes.txt", 2, warned)]);
			});
		}

		it("warns about a supply node on a province that does not exist", async () => {
			const { warnings } = await load(SupplyNodeLoader, "1 404", provinces);

			assert.deepStrictEqual(warnings, [{
				source: [{ type: "supplynode", id: 0 }, { type: "province", id: 404, color: 0 }],
				relatedFiles: ["map/supply_nodes.txt"],
				text: "Province with id 404 doesn't exist.",
			}]);
		});
	});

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
