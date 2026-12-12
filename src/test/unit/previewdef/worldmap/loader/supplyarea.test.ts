import * as assert from "assert";
import { checkStatesContiguous } from "../../../../../previewdef/worldmap/loader/supplyarea";

const state = (id: number, ...provinces: number[]) => ({ id, provinces });
const edge = (to: number, type = "") => ({ to, type, path: [] });

describe("supply area contiguity", () => {
	it("follows incoming links through any province of a state, not the reverse", () => {
		const provinces = [
			{ edges: [] },
			{ edges: [edge(0, "sea")] },
			{ edges: [] },
			{ edges: [edge(2)] },
		];
		const states = [state(8, 0), state(5, 3), state(2, 1, 2)];
		assert.strictEqual(checkStatesContiguous(states, provinces), undefined);
		assert.deepStrictEqual(checkStatesContiguous([states[1], states[0], states[2]], provinces), [8, 5]);
	});

	it("ignores missing provinces and impassable links and keeps both warning IDs in order", () => {
		const provinces = [
			{ edges: [] },
			{ edges: [edge(0), edge(0)] },
			{ edges: [edge(0, "impassable"), edge(4)] },
			{ edges: [edge(2)] },
			null,
		];
		const states = [state(9, 0, 4), state(7, 2, 99), state(3, 1), state(2, 3)];
		assert.deepStrictEqual(checkStatesContiguous(states, provinces), [7, 3]);
	});

	it("keeps every owner of a shared province and terminates on cycles and duplicate states", () => {
		const provinces = [{ edges: [edge(1)] }, { edges: [edge(0)] }, { edges: [edge(1)] }];
		const states = [state(1, 0), state(2, 1), state(3, 1), state(4, 2)];
		assert.strictEqual(checkStatesContiguous([...states, states[1]], provinces), undefined);
	});

	it("reads each candidate province's edges once along a long chain", () => {
		const states = Array.from({ length: 100 }, (_, id) => state(id, id));
		let reads = 0;
		const provinces = states.map(({ id }) => ({
			get edges() {
				reads++;
				return [edge(id - 1)];
			},
		}));
		assert.strictEqual(checkStatesContiguous(states, provinces), undefined);
		assert.ok(reads <= states.length, `read ${reads} edge lists for ${states.length} provinces`);
	});
});
