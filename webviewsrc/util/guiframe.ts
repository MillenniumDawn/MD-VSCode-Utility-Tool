import { overhang } from "./overhang";

// A window the host rendered at the size the game draws it, scaled down into a frame no wider than
// `maxWidth`. A transform rather than a zoom, so the sprites inside keep their own positioning. The
// host wraps the window in an element carrying its size as inline width and height.
export function buildGuiFrame(html: string, maxWidth: number, className: string): HTMLDivElement {
	const frame = document.createElement("div");
	frame.className = className;
	frame.innerHTML = html;

	const inner = frame.firstElementChild as HTMLElement | null;
	const windowWidth = parseInt(inner?.style.width ?? "0", 10);
	const windowHeight = parseInt(inner?.style.height ?? "0", 10);
	if (inner && windowWidth > 0) {
		// On the page for the measurement only: an element outside it has no layout.
		document.body.append(frame);
		const { left, top, right, bottom } = overhang(inner);
		frame.remove();

		const width = left + windowWidth + right;
		const height = top + windowHeight + bottom;
		const scale = Math.min(1, maxWidth / width);
		inner.style.left = `${left * scale}px`;
		inner.style.top = `${top * scale}px`;
		inner.style.transform = `scale(${scale})`;
		inner.style.transformOrigin = "top left";
		frame.style.width = Math.round(width * scale) + "px";
		frame.style.height = Math.round(height * scale) + "px";
	}

	return frame;
}
