import { applyIconState } from "../src/previewdef/toolbaricons";
import { Checkbox } from "./util/checkbox";
import { feLocalize } from "./util/i18n";
import { overhang } from "./util/overhang";
import {
	setState,
	getState,
	scrollToState,
	tryRun,
	subscribeRefreshButton,
	initCommon,
	restoredSelection,
} from "./util/common";

const existingCheckboxes: Checkbox[] = [];

initCommon();

let toggleVisibilityContentVisible = getState().toggleVisibilityContentVisible;
// How far the shown window is moved for the parts that stick out at its left and its top.
let room = { left: 0, top: 0 };

function folderChange(folder: string) {
	const elements = document.getElementsByClassName("containerwindow");
	setState({ folder: folder });

	for (let i = 0; i < elements.length; i++) {
		const element = elements[i] as HTMLDivElement;
		element.style.display = element.id === folder ? "block" : "none";
	}

	setupContainerWindowToggles(folder);
}

function setupContainerWindowToggles(folder: string) {
	existingCheckboxes.forEach((checkbox) => checkbox.dispose());
	existingCheckboxes.length = 0;

	const containerWindowVisibilities: Record<string, boolean> =
		getState().containerWindowVisibilities ?? {};
	const toggleVisibilityContentInner = document.getElementById(
		"toggleVisibilityContentInner",
	) as HTMLDivElement;
	toggleVisibilityContentInner.replaceChildren();
	const root = document.getElementById(folder)?.firstElementChild;
	const windows = Array.from(root?.querySelectorAll<HTMLElement>("[data-window-name]") ?? []);
	// Measured with every window shown, so that hiding one leaves the others where they are.
	windows.forEach((win) => {
		win.style.display = "block";
	});
	makeRoom();

	const toggleVisibility = document.getElementById(
		"toggleVisibility",
	) as HTMLButtonElement;
	toggleVisibility.disabled = windows.length === 0;
	if (toggleVisibility.disabled) {
		toggleVisibilityContentVisible = false;
		refreshToggleVisibilityContent();
		setState({ toggleVisibilityContentVisible });
	}

	const controls = new Map<HTMLElement, { key: string; depth: number; checkbox: Checkbox }>();
	const occurrences = new Map<string, number>();
	for (const win of windows) {
		const ancestor = win.parentElement?.closest<HTMLElement>("[data-window-name]");
		const parent = ancestor ? controls.get(ancestor) : undefined;
		const depth = parent ? parent.depth + 1 : 0;
		const name = win.dataset.windowName ?? "";
		// Only the saved state needs a key. Same-named siblings need separate occurrences.
		const path = `${parent?.key ?? ""}/${encodeURIComponent(name)}`;
		const occurrence = occurrences.get(path) ?? 0;
		occurrences.set(path, occurrence + 1);
		const key = `${path}:${occurrence}`;

		const row = document.createElement("div");
		row.style.paddingLeft = `${depth * 20}px`;
		const input = document.createElement("input");
		input.type = "checkbox";
		input.checked = containerWindowVisibilities[key] !== false;
		win.style.display = input.checked ? "block" : "none";
		row.append(input);
		toggleVisibilityContentInner.append(row);
		const checkbox = new Checkbox(input, name);
		existingCheckboxes.push(checkbox);
		controls.set(win, { key, depth, checkbox });

		input.addEventListener("change", () => {
			for (const [other, control] of controls) {
				if (win.contains(other) || (input.checked && other.contains(win))) {
					control.checkbox.input.checked = input.checked;
					control.checkbox.syncAriaChecked();
					other.style.display = input.checked ? "block" : "none";
					containerWindowVisibilities[control.key] = input.checked;
				}
			}
			setState({ containerWindowVisibilities });
		});
	}
}

function makeRoom() {
	const mainContent = document.getElementById("mainContent") as HTMLDivElement;
	room = overhang(mainContent);
	mainContent.style.left = `${room.left}px`;
	mainContent.style.top = `${room.top}px`;
}

// The view starts with the window's corner in its first third, however far parts stick out.
function scrollToWindow() {
	window.scroll(room.left - window.innerWidth / 3, room.top - window.innerHeight / 3);
}

function refreshToggleVisibilityContent() {
	const mainContent = document.getElementById("mainContent") as HTMLDivElement;
	const toggleVisibilityContent = document.getElementById(
		"toggleVisibilityContent",
	) as HTMLDivElement;
	toggleVisibilityContent.style.display = toggleVisibilityContentVisible
		? "block"
		: "none";
	mainContent.style.marginTop = toggleVisibilityContentVisible
		? "240px"
		: "40px";
	const toggle = document.getElementById("toggleVisibility");
	if (toggle) {
		applyIconState(toggle, "containerWindows", !!toggleVisibilityContentVisible, feLocalize);
	}
}

window.addEventListener(
	"load",
	tryRun(function () {
		const folderSelector = document.getElementById(
			"folderSelector",
		) as HTMLSelectElement;
		const remembered = getState().folder;
		const folder = restoredSelection(folderSelector, remembered);
		folderSelector.value = folder;
		// What was hidden belongs to the window that is gone, as after picking another one.
		if (remembered && folder !== remembered) {
			setState({ containerWindowVisibilities: {} });
		}
		folderChange(folder);
		folderSelector.addEventListener("change", function () {
			setState({ containerWindowVisibilities: {} });
			folderChange(this.value);
			scrollToWindow();
		});

		refreshToggleVisibilityContent();
		const toggleVisibility = document.getElementById(
			"toggleVisibility",
		) as HTMLButtonElement;
		toggleVisibility.addEventListener("click", () => {
			toggleVisibilityContentVisible = !toggleVisibilityContentVisible;
			refreshToggleVisibilityContent();
			setState({ toggleVisibilityContentVisible });
		});

		const { xOffset, yOffset } = getState();
		if (xOffset === undefined && yOffset === undefined) {
			scrollToWindow();
		} else {
			scrollToState();
		}
		subscribeRefreshButton();
	}),
);
