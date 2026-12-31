// A part this far outside is parked there to hide it, usually with a position of -1000 or beyond.
const parkedDistance = 900;

export interface Overhang {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

// How far the pictures and texts inside `box` reach past its edges. HOI4 lets the parts of a window
// lie outside it.
export function overhang(box: Element): Overhang {
	const edge = box.getBoundingClientRect();
	const reach = { left: 0, top: 0, right: 0, bottom: 0 };
	const grow = (side: keyof Overhang, distance: number) => {
		reach[side] = Math.max(reach[side], Math.ceil(distance));
	};
	for (const part of box.querySelectorAll("*")) {
		const drawn = drawnRect(part);
		if (!drawn?.width || !drawn.height) {
			continue;
		}
		if (edge.left - drawn.left < parkedDistance && edge.top - drawn.top < parkedDistance) {
			grow("left", edge.left - drawn.left);
			grow("top", edge.top - drawn.top);
		}
		if (drawn.left - edge.right < parkedDistance && drawn.top - edge.bottom < parkedDistance) {
			grow("right", drawn.right - edge.right);
			grow("bottom", drawn.bottom - edge.bottom);
		}
	}
	return reach;
}

// Where an element draws something of its own. A text box is often wider than its text, so the text
// itself counts.
function drawnRect(part: Element): DOMRect | undefined {
	if (part.firstElementChild) {
		return undefined;
	}
	if (part.textContent?.trim()) {
		const text = document.createRange();
		text.selectNodeContents(part);
		return text.getBoundingClientRect();
	}
	return window.getComputedStyle(part).backgroundImage === "none" ? undefined : part.getBoundingClientRect();
}
