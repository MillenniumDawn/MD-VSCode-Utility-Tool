import * as assert from "assert";
import { searchHtml, shrinkingDropdownHtml, traceStatusHtml } from "../../../previewdef/toolbarparts";
import { StyleTable } from "../../../util/styletable";

describe("previewdef/toolbarparts searchHtml", () => {
	it("renders a prefixed count beside its search input and applies an optional input class", () => {
		assert.strictEqual(
			searchHtml("label", "focus", "Search: ", "search-box"),
			'\n        <label for="focus-searchbox" class="label">Search: </label>\n        <input id="focus-searchbox" class="search-box" type="text" />\n        <span id="focus-search-count" class="focus-search-count"></span>',
		);
	});
});

describe("previewdef/toolbarparts shrinkingDropdownHtml", () => {
	it("lets the box give up width down to a floor, with every class in one attribute", () => {
		const styleTable = new StyleTable();
		const html = shrinkingDropdownHtml(styleTable, "box", "picker", "Pick: ", { selectClass: "capped", containerClass: "hidden" });
		const css = styleTable.toRawCss();

		assert.match(css, /\.st-conditionContainer \{\s*flex-shrink:1/);
		assert.match(css, /\.st-conditionRow \{[^}]*minmax\(130px, max-content\)/);
		assert.match(html, /<div id="box" class="st-conditionContainer hidden">/);
		assert.match(html, /<div id="picker" class="select multiple-select st-shrinkingSelect capped" tabindex="0" role="combobox"><span class="value"><\/span><\/div>/);
	});

	it("draws a native select around the options it is given", () => {
		const html = shrinkingDropdownHtml(new StyleTable(), "box", "picker", "Pick: ", { nativeOptions: '<option value="0">A</option>' });

		assert.match(html, /<select id="picker" class="[^"]*st-shrinkingSelect[^"]*"[^>]*><option value="0">A<\/option><\/select>/);
	});
});

describe("previewdef/toolbarparts traceStatusHtml", () => {
	it("cuts a long tracing text short with an ellipsis", () => {
		const styleTable = new StyleTable();
		const html = traceStatusHtml(styleTable, (_key, message) => message);

		assert.match(html, /<span id="trace-status" class="st-traceStatus">/);
		assert.match(styleTable.toRawCss(), /\.st-traceStatus \{[^}]*max-width:[^}]*overflow:hidden; text-overflow:ellipsis; white-space:nowrap;/);
	});
});
