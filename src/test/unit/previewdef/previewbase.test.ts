import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { PreviewBase } from "../../../previewdef/previewbase";
import { createEmitter } from "../../../util/emitter";
import { host } from "../../../util/host";
import { __resetLocalisationIndexForTests, __testHandlers, getLocalisedTextQuick } from "../../../util/localisationIndex";
import { settle } from "../async";
import { handOver } from "../host";
import { listed, useIndexWorld, workspaceFile } from "../indexes";

// An open preview shows the texts as the localisation files have them now.
describe("previewdef/previewbase localised text", () => {
	const world = useIndexWorld(__resetLocalisationIndexForTests, { localisationIndex: true });
	const document = { uri: workspaceFile("events/t.txt"), getText: () => "" } as vscode.TextDocument;
	let texts: Record<string, string>;
	let panel: { webview: { html: string } };

	// Shows one text. Notes each time it is asked to render again, and whether from fresh files.
	class TextPreview extends PreviewBase {
		public readonly asked: boolean[] = [];

		public override onDocumentChange(changed: vscode.TextDocument, dependencyChanged = false): Promise<void> {
			this.asked.push(dependencyChanged);
			return super.onDocumentChange(changed, dependencyChanged);
		}

		protected override get reloadOnConfigurationChange(): readonly string[] {
			return ["previewLocalisation", "localisationIndex"];
		}

		protected async getContent(): Promise<string> {
			return `<p>${await getLocalisedTextQuick("t.1.t")}</p>`;
		}
	}

	class PicturePreview extends TextPreview {
		protected override get reloadOnConfigurationChange(): readonly string[] {
			return ["gfxIndex"];
		}
	}

	beforeEach(() => {
		mock.timers.enable({ apis: ["setTimeout", "Date"] });
		handOver({
			...host(),
			EventEmitter: class {
				private readonly emitter = createEmitter<unknown>();
				event = this.emitter.event;
				fire = this.emitter.fire;
				dispose() {}
			},
		} as never);
		texts = { t: "Old title", other: "Other" };
		world.textDocuments = [document];
		world.list = (_root, half) => half === "workspace" ? listed(["t_l_english.yml", "other_l_english.yml"]) : [];
		world.read = (relativePath) => {
			const name = relativePath.endsWith("/t_l_english.yml") ? "t" : "other";
			return Buffer.from(`l_english:\n ${name}.1.t:0 "${texts[name]}"\n`);
		};
	});

	afterEach(() => mock.timers.reset());

	async function open<T extends TextPreview>(type: new (uri: vscode.Uri, panel: vscode.WebviewPanel) => T): Promise<T> {
		const never = () => ({ dispose: () => undefined });
		panel = { webview: { html: "", onDidReceiveMessage: never }, onDidDispose: never } as never;
		const preview = new type(document.uri, panel as unknown as vscode.WebviewPanel);
		await preview.initializePanelContent(document);
		assert.strictEqual(panel.webview.html, "<p>Old title</p>");
		return preview;
	}

	function edit(name: string): void {
		texts[name] = "New title";
		__testHandlers.onChangeTextDocument({
			document: { uri: workspaceFile(`localisation/${name}_l_english.yml`) },
		} as vscode.TextDocumentChangeEvent);
	}

	async function pass(ms: number): Promise<void> {
		mock.timers.tick(ms);
		await settle();
	}

	it("shows an edited text without reading the preview's own files again", async () => {
		const preview = await open(TextPreview);
		edit("t");
		await pass(1000);
		await pass(100);
		assert.strictEqual(panel.webview.html, "<p>New title</p>");
		assert.deepStrictEqual(preview.asked, [false]);
	});

	it("renders once for files that change one after another", async () => {
		const preview = await open(TextPreview);
		edit("other");
		await pass(50);
		edit("t");
		await pass(950);
		await pass(50);
		assert.deepStrictEqual(preview.asked, []);
		await pass(100);
		assert.strictEqual(panel.webview.html, "<p>New title</p>");
		assert.strictEqual(preview.asked.length, 1);
	});

	it("leaves a preview without localised text alone", async () => {
		const preview = await open(PicturePreview);
		edit("t");
		await pass(1000);
		await pass(100);
		assert.deepStrictEqual(preview.asked, []);
	});

	it("leaves out a preview that was closed", async () => {
		const preview = await open(TextPreview);
		preview.dispose();
		edit("t");
		await pass(1000);
		await pass(100);
		assert.deepStrictEqual(preview.asked, []);
	});

	it("cancels a queued localisation refresh when the preview closes", async () => {
		const preview = await open(TextPreview);
		edit("t");
		await pass(1000);
		preview.dispose();
		await pass(100);
		assert.deepStrictEqual(preview.asked, []);
	});

	it("leaves out a preview whose file is no longer open", async () => {
		const preview = await open(TextPreview);
		world.textDocuments = [];
		edit("t");
		await pass(1000);
		await pass(100);
		assert.deepStrictEqual(preview.asked, []);
	});
});
