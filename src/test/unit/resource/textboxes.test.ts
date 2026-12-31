import * as assert from "assert";
import * as fs from "fs";
import { JSDOM } from "jsdom";
import * as path from "path";
import type * as vscode from "vscode";
import { renderBopFile } from "../../../previewdef/bop/contentbuilder";
import { BopLoader } from "../../../previewdef/bop/loader";
import { FocusIconCatalog } from "../../../previewdef/focusiconcatalog/catalog";
import { renderedHtml } from "../../../previewdef/updateablepreview";
import { handOver } from "../host";

const themes = {
	"vscode-dark": "dark",
	"vscode-high-contrast": "dark",
	"vscode-light": "normal",
	"vscode-high-contrast vscode-high-contrast-light": "normal",
};

describe("resource/common.css text boxes", () => {
	beforeEach(() => handOver({ workspace: { getConfiguration: () => ({}) } }));

	// A page with its stylesheets and two colors of a theme. VS Code puts the kind of theme on the body.
	function open(html: string, theme: string, ...sheets: string[]): (selector: string) => CSSStyleDeclaration {
		const { window } = new JSDOM(html);
		const css = sheets
			.map((sheet) => fs.readFileSync(path.resolve(__dirname, "../../../../../resource", `${sheet}.css`), "utf8"))
			.join("\n")
			.replaceAll("var(--vscode-input-background)", "rgb(1, 2, 3)")
			.replaceAll("var(--vscode-input-foreground)", "rgb(4, 5, 6)");
		window.document.head.insertAdjacentHTML("beforeend", `<style>${css}</style>`);
		window.document.body.className = theme;
		return (selector) => window.getComputedStyle(window.document.querySelector(selector)!);
	}

	async function balanceOfPower(): Promise<string> {
		const loader = new BopLoader("test.txt");
		loader.load = async () => ({ result: { bops: { bops: [] }, gfxFiles: [], templates: {}, decisions: {} }, dependencies: [] });
		const page = await renderBopFile(loader, {} as vscode.Uri, {} as vscode.Webview);
		assert.ok(typeof page !== "string");
		return renderedHtml(page);
	}

	function iconCatalog(): string {
		const webview = { html: "", onDidReceiveMessage: () => undefined };
		new FocusIconCatalog({ webview } as unknown as vscode.WebviewPanel).initialize();
		return webview.html;
	}

	for (const [theme, scheme] of Object.entries(themes)) {
		it(`have the colors of the theme in the balance of power toolbar and the icon catalog, ${theme}`, async () => {
			for (const box of [
				open(await balanceOfPower(), theme, "common", "boppreview")("#bop-number"),
				open(iconCatalog(), theme, "common")("#catalog-search"),
			]) {
				assert.strictEqual(box.backgroundColor, "rgb(1, 2, 3)");
				assert.strictEqual(box.color, "rgb(4, 5, 6)");
				assert.strictEqual(box.getPropertyValue("color-scheme"), scheme);
			}
		});
	}

	it("stand in one line with the buttons and the checkbox of the balance of power toolbar", async () => {
		const styleOf = open(await balanceOfPower(), "vscode-dark", "common", "boppreview");

		assert.strictEqual(styleOf("#bop-number").height, "20px");
		assert.strictEqual(styleOf(".bop-controls").height, "20px");
		assert.strictEqual(styleOf(".bop-controls").alignItems, "center");
	});
});
