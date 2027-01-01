import * as assert from "assert";
import { useInlineLayout } from "./layout";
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

// Two windows of 300x100. A child window of the first has a picture 400px left of the corner and
// 62px above it, the second has nothing outside.
const pagesWithRoom = guiPage(["first_window", "second_window"]).replace(
	'<div data-window-name="Child">',
	'<div data-window-name="Child" style="left:-400px;top:-62px"><div style="width:40px;height:40px;background-image:url(x.png)"></div>',
);

async function openWithRoom(saved: Record<string, unknown> = {}) {
	const scrolls: number[][] = [];
	const { document } = await openPage(pagesWithRoom, saved, () => {
		const page = window as unknown as import("jsdom").DOMWindow;
		useInlineLayout(page);
		Object.assign(page, { innerWidth: 600, innerHeight: 900, scroll: (x: number, y: number) => scrolls.push([x, y]) });
		require("../../../../webviewsrc/guipreview");
	});
	const { style } = document.getElementById("mainContent")!;
	const change = (element: HTMLElement) => element.dispatchEvent(new window.Event("change"));
	return {
		movedBy: () => [style.left, style.top],
		scrolledTo: () => scrolls.at(-1),
		pick(name: string) {
			const select = document.getElementById("folderSelector") as HTMLSelectElement;
			select.value = `containerwindow_${name}`;
			change(select);
		},
		toggleChild() {
			const checkbox = document.querySelector<HTMLInputElement>("#toggleVisibilityContentInner input")!;
			checkbox.checked = !checkbox.checked;
			change(checkbox);
		},
	};
}

describe("gui preview room for parts outside a window", () => {
	afterEach(closePage);

	it("moves the picked window by as much as its parts stick out", async () => {
		const page = await openWithRoom();
		assert.deepStrictEqual(page.movedBy(), ["400px", "62px"]);
		page.pick("second_window");
		assert.deepStrictEqual(page.movedBy(), ["0px", "0px"]);
	});

	it("keeps the room while the child window that needs it is hidden", async () => {
		const page = await openWithRoom();
		page.toggleChild();
		assert.deepStrictEqual(page.movedBy(), ["400px", "62px"]);
	});

	it("makes the room again for a window left with that child hidden", async () => {
		const page = await openWithRoom();
		page.toggleChild();
		page.pick("second_window");
		page.pick("first_window");
		assert.deepStrictEqual(page.movedBy(), ["400px", "62px"]);
	});

	it("starts with the corner of the picked window in the first third of the view", async () => {
		const page = await openWithRoom();
		assert.deepStrictEqual(page.scrolledTo(), [200, -238]);
		page.pick("second_window");
		assert.deepStrictEqual(page.scrolledTo(), [-200, -300]);
	});

	it("comes back to where the reader had scrolled", async () => {
		const page = await openWithRoom({ xOffset: 5, yOffset: 7 });
		assert.deepStrictEqual(page.scrolledTo(), [5, 7]);
	});
});
