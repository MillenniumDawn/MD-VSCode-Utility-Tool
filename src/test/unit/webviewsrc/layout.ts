// jsdom lays nothing out. This places elements by their inline left, top, width and height, as the
// previews place the parts of a game window, and a text by its alignment at 10px per character.
import { DOMWindow } from "jsdom";

export function useInlineLayout(window: DOMWindow): void {
	const px = (value: string) => parseFloat(value) || 0;
	const rect = (left: number, top: number, width: number, height: number) => new window.DOMRect(left, top, width, height);
	const box = (element: HTMLElement): DOMRect => {
		let left = 0;
		let top = 0;
		for (let node: HTMLElement | null = element; node; node = node.parentElement) {
			if (node.style.display === "none" || !node.isConnected) {
				return rect(0, 0, 0, 0);
			}
			left += px(node.style.left);
			top += px(node.style.top);
		}
		return rect(left, top, px(element.style.width), px(element.style.height));
	};

	window.Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
		return box(this);
	};
	window.Range.prototype.getBoundingClientRect = function (this: Range) {
		const element = this.startContainer as HTMLElement;
		const { left, top, width, height } = box(element);
		const text = height && element.textContent.trim().length * 10;
		return rect(element.style.textAlign === "center" ? left + (width - text) / 2 : left, top, text, height);
	};
}
