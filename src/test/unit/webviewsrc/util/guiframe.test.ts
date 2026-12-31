import * as assert from "assert";
import { JSDOM } from "jsdom";
import { buildGuiFrame } from "../../../../../webviewsrc/util/guiframe";
import { useInlineLayout } from "../layout";

// A 500x300 window with one picture at this position, in a frame at most 300px wide.
function frameWith(left: number, top: number) {
	const { window } = new JSDOM("");
	useInlineLayout(window);
	Object.assign(globalThis, { window, document: window.document });
	const frame = buildGuiFrame(
		`<div style="width:500px;height:300px"><div style="left:${left}px;top:${top}px;width:40px;height:40px;background-image:url(x.png)"></div></div>`,
		300,
		"gui-frame",
	);
	const { style } = frame.firstElementChild as HTMLElement;
	assert.strictEqual(window.document.body.childElementCount, 0);
	return {
		frame: [frame.style.width, frame.style.height],
		window: [style.left, style.top, style.transform],
	};
}

describe("webviewsrc/util/guiframe", () => {
	afterEach(() => {
		delete (globalThis as any).window;
		delete (globalThis as any).document;
	});

	it("scales a window down to the width of the frame", () => {
		assert.deepStrictEqual(frameWith(10, 10), {
			frame: ["300px", "180px"],
			window: ["0px", "0px", "scale(0.6)"],
		});
	});

	it("makes room for a part above and left of the window's corner", () => {
		assert.deepStrictEqual(frameWith(-100, -60), {
			frame: ["300px", "180px"],
			window: ["50px", "30px", "scale(0.5)"],
		});
	});

	it("makes room for a part right of and below the window", () => {
		assert.deepStrictEqual(frameWith(560, 280), {
			frame: ["300px", "160px"],
			window: ["0px", "0px", "scale(0.5)"],
		});
	});
});
