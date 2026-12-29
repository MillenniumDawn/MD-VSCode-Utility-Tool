import * as assert from "assert";
import { searchHtml, traceStatusHtml } from "../../../previewdef/toolbarparts";
import { StyleTable } from "../../../util/styletable";

describe("previewdef/toolbarparts searchHtml", () => {
	it("renders a prefixed count beside its search input and applies an optional input class", () => {
		assert.strictEqual(
			searchHtml("label", "focus", "Search: ", "search-box"),
			'\n        <label for="focus-searchbox" class="label">Search: </label>\n        <input id="focus-searchbox" class="search-box" type="text" />\n        <span id="focus-search-count" class="focus-search-count"></span>',
		);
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
