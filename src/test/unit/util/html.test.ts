import * as assert from "assert";
import { JSDOM } from "jsdom";
import type * as vscode from "vscode";
import { refreshFeatureFlags } from "../../../util/featureflags";
import { errorPage, html, loadingShellHtml } from "../../../util/html";
import { handOver } from "../host";

function policyOf(page: string): string[] {
	const policy = /Content-Security-Policy" content="([^"]*)"/.exec(page)?.[1] ?? "";
	return policy.split(";").map((directive) => directive.trim());
}

describe("util/html", () => {
	const webview = { asWebviewUri: (uri: unknown) => uri, cspSource: "stub-csp" } as unknown as vscode.Webview;

	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		refreshFeatureFlags();
	});

	// A form in a preview is the one thing mod markup could still use to send a reader off the page.
	it("lets no form submit from a preview page", () => {
		assert.ok(policyOf(html(webview, "", [])).includes("form-action 'none'"));
	});

	it("lets no form submit from the loading shell", () => {
		assert.ok(policyOf(loadingShellHtml("Loading")).includes("form-action 'none'"));
	});

	it("posts reload when the standalone error page button is clicked", async () => {
		const uri = { toString: () => "file:///ws/common/national_focus/focuses.txt" } as vscode.Uri;
		const messages: unknown[] = [];
		const dom = new JSDOM(errorPage(webview, uri, new Error("Bad focus tree")), {
			runScripts: "dangerously",
			beforeParse(window) {
				Object.assign(window, { acquireVsCodeApi: () => ({
					postMessage: (message: unknown) => messages.push(structuredClone(message)),
				}) });
			},
		});
		try {
			const document = dom.window.document;
			await new Promise<void>(resolve => document.addEventListener("DOMContentLoaded", () => resolve(), { once: true }));
			const reload = document.querySelector<HTMLButtonElement>("#preview-reload");
			assert.ok(reload);
			assert.deepStrictEqual(messages, []);
			reload.click();
			assert.deepStrictEqual(messages, [{ command: "reload" }]);
		} finally {
			dom.window.close();
		}
	});
});
