import * as assert from "assert";
import { closePage, openPage } from "./page";

// The page as the host renders it: one option and one hidden window per containerwindowtype.
function guiPage(windows: string[]): string {
	const options = windows.map((name) => `<option value="containerwindow_${name}">${name}</option>`);
	const containers = windows.map((name) => `
		<div id="containerwindow_${name}" class="containerwindow">
			<div data-window-name="${name}"><div data-window-name="Child"></div></div>
		</div>`);
	return `
		<div class="select-container"><select id="folderSelector">${options.join("")}</select></div>
		<button id="toggleVisibility"></button>
		<div id="toggleVisibilityContent"><div id="toggleVisibilityContentInner"></div></div>
		<div id="mainContent">${containers.join("")}</div>`;
}

// What the reader sees after an edit redraws a panel that had `second_window` picked and its child
// hidden.
async function redraw(windows: string[]) {
	const saved = {
		folder: "containerwindow_second_window",
		containerWindowVisibilities: { "/Child:0": false },
	};
	const { document, state } = await openPage(guiPage(windows), saved, () =>
		require("../../../../webviewsrc/guipreview") as typeof import("../../../../webviewsrc/guipreview"));
	const selected = (document.getElementById("folderSelector") as HTMLSelectElement).value;
	return {
		selected,
		shown: Array.from(document.querySelectorAll<HTMLElement>(".containerwindow"))
			.filter((element) => element.style.display === "block")
			.map((element) => element.id),
		childDisplay: document.getElementById(selected)
			?.querySelector<HTMLElement>('[data-window-name="Child"]')?.style.display,
		childChecked: document.querySelector<HTMLInputElement>("#toggleVisibilityContentInner input")?.checked,
		state: state(),
	};
}

const firstWindowWithNothingHidden = {
	selected: "containerwindow_first_window",
	shown: ["containerwindow_first_window"],
	childDisplay: "block",
	childChecked: true,
	state: { folder: "containerwindow_first_window", containerWindowVisibilities: {} },
};

describe("gui preview redraw", () => {
	afterEach(closePage);

	it("falls back to the first window when the picked one was renamed", async () => {
		assert.deepStrictEqual(await redraw(["first_window", "second_windowX"]), firstWindowWithNothingHidden);
	});

	it("falls back to the first window when the picked one was removed", async () => {
		assert.deepStrictEqual(await redraw(["first_window", "third_window"]), firstWindowWithNothingHidden);
	});

	it("keeps the picked window and what was hidden in it while it is still listed", async () => {
		assert.deepStrictEqual(await redraw(["first_window", "second_window"]), {
			selected: "containerwindow_second_window",
			shown: ["containerwindow_second_window"],
			childDisplay: "none",
			childChecked: false,
			state: {
				folder: "containerwindow_second_window",
				containerWindowVisibilities: { "/Child:0": false },
			},
		});
	});
});
