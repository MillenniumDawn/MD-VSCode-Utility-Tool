import * as assert from "assert";
import type * as vscode from "vscode";
import {
	UpdateablePreviewBase,
	LoaderRenderResult,
	hashUpdate,
} from "../../../previewdef/updateablepreview";
import { handOver } from "../host";

interface PreviewState {
	latestRender: LoaderRenderResult | undefined;
	lastRenderHash: number | undefined;
	latestUpdateMessage: unknown;
	htmlPropertyStale: boolean;
	lastSideFingerprint: string | undefined;
}

class TestPreview extends UpdateablePreviewBase {
	public applied: { assigned: boolean; sideChanged: boolean }[] = [];
	public next!: LoaderRenderResult;

	public full(document: vscode.TextDocument): Promise<string> {
		return this.getContent(document);
	}

	public update(document: vscode.TextDocument): Promise<void> {
		return this.sendPartialUpdate(document);
	}

	public get state(): PreviewState {
		return this as unknown as PreviewState;
	}

	protected renderContent(): Promise<LoaderRenderResult> {
		return Promise.resolve(this.next);
	}

	protected onRenderApplied(_rendered: LoaderRenderResult, assigned: boolean, sideChanged: boolean): Promise<void> {
		this.applied.push({ assigned, sideChanged });
		return Promise.resolve();
	}
}

const uri = { toString: () => "file:///mod/tree.txt" } as vscode.Uri;
const document = { uri, getText: () => "source" } as vscode.TextDocument;
const render = (fingerprint: string, sideFingerprint = "I1"): LoaderRenderResult => ({
	html: `<full>${fingerprint}</full>`,
	update: { data: { n: fingerprint } },
	fingerprint,
	sideFingerprint,
});

function makePreview() {
	const disposable = { dispose() {} };
	handOver({
		EventEmitter: class {
			event = () => disposable;
			fire() {}
			dispose() {}
		} as any,
		Disposable: {
			from: (...disposables: { dispose(): void }[]) => ({
				dispose: () => disposables.forEach(d => d.dispose()),
			}),
		} as any,
	});
	const posted: unknown[] = [];
	const html: string[] = [];
	let delivery: Promise<boolean> = Promise.resolve(true);
	let onPost = () => undefined as void;
	let onViewState = () => undefined as void;
	const panel = {
		visible: true,
		webview: {
			get html() { return html.at(-1) ?? ""; },
			set html(value: string) { html.push(value); },
			postMessage: (message: unknown) => {
				posted.push(message);
				onPost();
				return delivery;
			},
			onDidReceiveMessage: () => disposable,
		},
		onDidChangeViewState: (listener: () => void) => { onViewState = listener; return disposable; },
		onDidDispose: () => disposable,
	};
	const preview = new TestPreview(uri, panel as unknown as vscode.WebviewPanel);
	return {
		preview, posted, html,
		dropPosts() { delivery = Promise.resolve(false); },
		deliverPosts() { delivery = Promise.resolve(true); },
		setVisible(visible: boolean) { panel.visible = visible; onViewState(); },
		deferPost() {
			let resolve!: (delivered: boolean) => void;
			delivery = new Promise<boolean>(done => { resolve = done; });
			const started = new Promise<void>(done => { onPost = done; });
			return { started, resolve };
		},
	};
}

describe("previewdef/updateablepreview deferred posts", () => {
	it("applies a delivered update without assigning HTML", async () => {
		const h = makePreview();
		h.preview.next = render("S1");
		await h.preview.full(document);
		h.preview.applied.length = 0;
		h.preview.next = render("S2");
		await h.preview.update(document);
		assert.strictEqual(h.posted.length, 1);
		assert.deepStrictEqual(h.html, []);
		assert.strictEqual(h.preview.state.latestRender, h.preview.next);
		assert.strictEqual(h.preview.state.htmlPropertyStale, true);
		assert.deepStrictEqual(h.preview.applied, [{ assigned: false, sideChanged: false }]);
	});

	it("reports a live side-channel-only update", async () => {
		const h = makePreview();
		h.preview.next = render("S1");
		await h.preview.full(document);
		h.preview.applied.length = 0;
		h.preview.next = render("S1", "I2");
		await h.preview.update(document);
		assert.deepStrictEqual(h.posted, []);
		assert.deepStrictEqual(h.html, []);
		assert.strictEqual(h.preview.state.lastSideFingerprint, "I2");
		assert.deepStrictEqual(h.preview.applied, [{ assigned: false, sideChanged: true }]);
	});

	it("assigns fallback HTML when a live panel drops the post", async () => {
		const h = makePreview();
		h.preview.next = render("S1");
		await h.preview.full(document);
		h.preview.applied.length = 0;
		h.preview.next = render("S2");
		h.dropPosts();
		await h.preview.update(document);
		assert.deepStrictEqual(h.html, ["<full>S2</full>"]);
		assert.strictEqual(h.preview.state.latestRender, h.preview.next);
		assert.strictEqual(h.preview.state.latestUpdateMessage, undefined);
		assert.strictEqual(h.preview.state.htmlPropertyStale, false);
		assert.deepStrictEqual(h.preview.applied, [{ assigned: true, sideChanged: false }]);
	});

	for (const delivered of [true, false]) {
		it(`does not apply a post resolving ${delivered} after disposal`, async () => {
			const h = makePreview();
			const first = render("S1");
			h.preview.next = first;
			await h.preview.full(document);
			h.preview.applied.length = 0;
			const hash = h.preview.state.lastRenderHash;
			const gate = h.deferPost();
			h.preview.next = render("S2", "I2");
			const pending = h.preview.update(document);
			await gate.started;
			h.preview.dispose();
			gate.resolve(delivered);
			await pending;
			assert.strictEqual(h.posted.length, 1);
			assert.deepStrictEqual(h.html, []);
			assert.deepStrictEqual(h.preview.applied, []);
			assert.strictEqual(h.preview.state.latestRender, first);
			assert.strictEqual(h.preview.state.lastRenderHash, hash);
			assert.strictEqual(h.preview.state.lastSideFingerprint, "I1");
			assert.strictEqual(h.preview.state.latestUpdateMessage, undefined);
			assert.strictEqual(h.preview.state.htmlPropertyStale, false);
		});
	}
});

describe("previewdef/updateablepreview hashUpdate", () => {
	it("ignores the order of the style rules and nothing else about them", () => {
		const hash = (styleCss: string) => hashUpdate({ styleCss, data: { n: 1 } });
		const rules = hash(".a { top: 0; }\n.b { top: 1px; }\n");
		assert.strictEqual(hash(".b { top: 1px; }\n.a { top: 0; }\n"), rules);
		assert.notStrictEqual(hash(".a { top: 0; }\n.b { top: 2px; }\n"), rules);
		assert.notStrictEqual(hash(".a { top: 0; }\n"), rules);
	});
});

describe("previewdef/updateablepreview unchanged stylesheet", () => {
	const A = ".st-a { top: 0; }\n.st-b { top: 1px; }\n";
	const reordered = ".st-b { top: 1px; }\n.st-a { top: 0; }\n";
	const B = ".st-a { top: 2px; }\n.st-b { top: 1px; }\n";

	const styled = (n: string, styleCss: string): LoaderRenderResult => ({
		html: `<full>${n}</full>`,
		update: { styleCss, data: { n } },
	});

	async function open(styleCss = A) {
		const h = makePreview();
		let edits = 0;
		h.preview.next = styled("open", styleCss);
		await h.preview.full(document);
		return {
			...h,
			// Sends one edit and answers the stylesheet that went to the page with it.
			async edit(next: string): Promise<string | undefined> {
				h.preview.next = styled(`edit ${++edits}`, next);
				await h.preview.update(document);
				return (h.posted.at(-1) as { styleCss?: string }).styleCss;
			},
		};
	}

	it("leaves out a stylesheet the page has, in either rule order", async () => {
		const h = await open();
		assert.strictEqual(await h.edit(A), undefined);
		assert.strictEqual(await h.edit(reordered), undefined);
		assert.deepStrictEqual(h.posted.at(-1), { type: "updateBody", data: { n: "edit 2" } });
		// A repost goes into a page rebuilt from the html, so it carries everything.
		assert.deepStrictEqual(h.preview.state.latestUpdateMessage, { type: "updateBody", styleCss: reordered, data: { n: "edit 2" } });
	});

	it("sends every stylesheet after one that differs from the html, even a change back", async () => {
		const h = await open();
		assert.strictEqual(await h.edit(B), B);
		assert.strictEqual(await h.edit(B), B);
		assert.strictEqual(await h.edit(A), A);
	});

	it("compares against the html a hidden panel was given", async () => {
		const h = await open();
		await h.edit(B);
		h.setVisible(false);
		h.setVisible(true);
		assert.strictEqual(await h.edit(B), undefined);
		assert.strictEqual(await h.edit(A), A);
	});

	it("compares against the html assigned while the panel was hidden", async () => {
		const h = await open();
		h.setVisible(false);
		h.preview.next = styled("while hidden", B);
		await h.preview.update(document);
		h.setVisible(true);
		assert.strictEqual(await h.edit(B), undefined);
	});

	it("compares against the html assigned after a dropped post", async () => {
		const h = await open();
		h.dropPosts();
		await h.edit(B);
		h.deliverPosts();
		assert.strictEqual(await h.edit(B), undefined);
	});

	it("sends the stylesheet when the panel was hidden while a change was in flight", async () => {
		const h = await open();
		const gate = h.deferPost();
		const pending = h.edit(B);
		await gate.started;
		h.setVisible(false);
		gate.resolve(true);
		await pending;
		h.deliverPosts();
		h.setVisible(true);
		assert.strictEqual(await h.edit(A), A);
	});
});
