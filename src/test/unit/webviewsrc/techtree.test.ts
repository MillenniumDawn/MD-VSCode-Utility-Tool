import * as assert from "assert";
import { closePage, openPage } from "./page";

const techPage = `
	<div class="select-container"><select id="folderSelector">
		<option value="techfolder_a">A</option><option value="techfolder_b">B</option>
	</select></div>
	<div id="techtreecontent">
		<div id="techfolder_a" class="techfolder"></div><div id="techfolder_b" class="techfolder"></div>
	</div>`;

async function redraw(picked: string) {
	const { document, state } = await openPage(techPage, { folder: picked }, () =>
		require("../../../../webviewsrc/techtree") as typeof import("../../../../webviewsrc/techtree"));
	return {
		selected: (document.getElementById("folderSelector") as HTMLSelectElement).value,
		shown: Array.from(document.querySelectorAll<HTMLElement>(".techfolder"))
			.filter((element) => element.style.display === "block")
			.map((element) => element.id),
		remembered: state().folder,
	};
}

describe("technology preview redraw", () => {
	afterEach(closePage);

	it("falls back to the first folder when the picked one is gone", async () => {
		assert.deepStrictEqual(await redraw("techfolder_gone"), {
			selected: "techfolder_a",
			shown: ["techfolder_a"],
			remembered: "techfolder_a",
		});
	});

	it("keeps the picked folder while it is still listed", async () => {
		assert.deepStrictEqual(await redraw("techfolder_b"), {
			selected: "techfolder_b",
			shown: ["techfolder_b"],
			remembered: "techfolder_b",
		});
	});
});
