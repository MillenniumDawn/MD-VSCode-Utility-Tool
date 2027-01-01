import * as assert from "assert";
import { closePage, openPage } from "../page";

interface Item {
	id: string;
	name: string;
	element: HTMLElement;
}

describe("webviewsrc/util/searchbox text as typed", () => {
	afterEach(() => closePage());

	async function open(saved: Record<string, unknown> = {}) {
		const compared: string[] = [];
		const { document: page, state } = await openPage(
			'<input id="box"><span id="count"></span><div id="FR_navy"></div><div id="FR_army"></div>',
			saved,
			() => {
				const { SearchBox } = require("../../../../../webviewsrc/util/searchbox") as typeof import("../../../../../webviewsrc/util/searchbox");
				const items: Item[] = [...document.querySelectorAll("div")].map((element) => ({ id: element.id, name: element.id.toLowerCase(), element }));
				const search = new SearchBox<Item>({
					boxId: "box",
					countId: "count",
					stateKey: "query",
					noMatchesKey: "none",
					countKey: "some",
					matches: (item, query) => {
						compared.push(query);
						return item.name.includes(query);
					},
					target: (item) => ({ id: item.id, element: item.element, highlight: item.element }),
				});
				search.wire();
				search.refresh(items);
			},
		);
		const box = page.querySelector<HTMLInputElement>("#box")!;
		const count = () => page.querySelector("#count")!.textContent;
		const type = (text: string) => {
			box.value = text;
			box.dispatchEvent(new (page.defaultView as any).Event("input"));
		};
		const enter = () => box.dispatchEvent(new (page.defaultView as any).KeyboardEvent("keypress", { key: "Enter" }));
		return { box, compared, count, enter, state, type };
	}

	it("keeps the case for the reader and ignores it for the search", async () => {
		const { box, compared, count, state, type } = await open();

		type("FR_Navy");

		assert.strictEqual(box.value, "FR_Navy");
		assert.strictEqual(state().query, "FR_Navy");
		assert.ok(compared.length > 0 && compared.every((query) => query === "fr_navy"), compared.join());
		assert.strictEqual(count(), "-/1");
	});

	it("shows a restored search the way it was typed", async () => {
		const { box, count } = await open({ query: "FR_Navy" });

		assert.strictEqual(box.value, "FR_Navy");
		assert.strictEqual(count(), "-/1");
	});

	it("remembers a change of case without starting the search over", async () => {
		const { count, enter, state, type } = await open();
		type("fr_");
		enter();
		enter();
		assert.strictEqual(count(), "2/2");

		type("FR_");

		assert.strictEqual(state().query, "FR_");
		assert.strictEqual(count(), "2/2");
	});
});
