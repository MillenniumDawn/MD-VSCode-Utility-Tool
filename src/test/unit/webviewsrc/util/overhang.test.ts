import * as assert from "assert";
import { JSDOM } from "jsdom";
import { overhang } from "../../../../../webviewsrc/util/overhang";
import { useInlineLayout } from "../layout";

// How far parts reach out of a 300x100 window, whose corner is at 50, 70 of the page.
function measure(parts: string): number[] {
	const { window } = new JSDOM(`<div style="left:50px;top:70px;width:300px;height:100px">${parts}</div>`);
	useInlineLayout(window);
	Object.assign(globalThis, { window, document: window.document });
	const { left, top, right, bottom } = overhang(window.document.body.firstElementChild!);
	return [left, top, right, bottom];
}
const picture = (left: number, top: number) =>
	`<div style="left:${left}px;top:${top}px;width:40px;height:40px"><div style="width:40px;height:40px;background-image:url(x.png)"></div></div>`;
const text = (style: string, value: string) => `<div style="height:20px;${style}">${value}</div>`;

describe("webviewsrc/util/overhang", () => {
	afterEach(() => {
		delete (globalThis as any).window;
		delete (globalThis as any).document;
	});

	it("is how far the furthest picture or text reaches past each edge", () => {
		assert.deepStrictEqual(measure(picture(10, -62) + picture(-30.5, 5) + text("left:-12px;top:-8px", "Name")), [31, 62, 0, 0]);
		assert.deepStrictEqual(measure(picture(280, 10) + picture(5, 95)), [0, 0, 20, 35]);
	});

	it("is nothing for a window with every part inside", () => {
		assert.deepStrictEqual(measure(picture(0, 0) + picture(260, 60)), [0, 0, 0, 0]);
	});

	it("goes by the text, not by the wider box it is centered in", () => {
		assert.deepStrictEqual(measure(text("left:-100px;width:500px;text-align:center", "Title")), [0, 0, 0, 0]);
	});

	it("leaves out what draws nothing", () => {
		const empty = '<div style="left:-50px;top:-50px;width:20px;height:20px"></div>';
		const hidden = `<div style="display:none">${picture(-20, -20)}</div>`;
		assert.deepStrictEqual(measure(empty + hidden + text("left:-50px;top:-50px;width:90px", " ")), [0, 0, 0, 0]);
	});

	it("leaves out a part parked far outside to hide it, with both of its distances", () => {
		assert.deepStrictEqual(measure(picture(-991, -5) + picture(-5, -9999) + picture(-700, -3)), [700, 3, 0, 0]);
		assert.deepStrictEqual(measure(picture(1300, 90) + picture(280, 9999) + picture(900, 70)), [0, 0, 640, 10]);
	});
});
