import * as assert from "assert";
import type * as vscode from "vscode";
import { contextContainer } from "../../context";
import { normalizeRender, renderedHtml, LoaderRender } from "../../previewdef/updateablepreview";
import { loadI18n } from "../../util/i18n";
import { handOver } from "./host";

// Renders a preview page with a translation loaded and checks that the page gets the table once,
// ahead of the scripts that read it.
export async function assertPageGetsTable(pageScript: string, render: (webview: vscode.Webview) => Promise<LoaderRender>): Promise<void> {
	// Without an extension context and a way to join paths, every script tag gets an empty src.
	handOver({
		workspace: { getConfiguration: () => ({}) },
		Uri: { joinPath: (_base: vscode.Uri, path: string) => path as unknown as vscode.Uri },
	});
	const previous = contextContainer.current;
	contextContainer.current = { extensionUri: {} } as vscode.ExtensionContext;
	loadI18n("ru", () => ({ "zoom.in": "translated" }));
	try {
		const webview = { asWebviewUri: (u: unknown) => u, cspSource: "" } as unknown as vscode.Webview;
		const page = renderedHtml(normalizeRender(await render(webview)));

		const parts = page.split("window.__i18ntable = ");
		assert.strictEqual(parts.length, 2, `the table is in the page ${parts.length - 1} times`);
		assert.ok(parts[1]!.startsWith('{"zoom.in":"translated"};'));
		for (const file of ["common.js", pageScript]) {
			assert.ok(page.indexOf(`src="static/${file}"`) > parts[0]!.length, `${file} does not load after the table`);
		}
	} finally {
		contextContainer.current = previous;
		loadI18n("en", () => undefined);
	}
}
