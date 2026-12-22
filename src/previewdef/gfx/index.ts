import { localize } from "../../util/i18n";
import type * as vscode from "vscode";
import { renderGfxFile } from "./contentbuilder";
import { loadPictures, textureToken } from "./pictures";
import { maxTexturesPerRequest, PictureRequest } from "./protocol";
import { definePreview } from "../definition";
import { UpdateablePreviewBase, LoaderRender } from "../updateablepreview";
import { isOptionalString, isRecord } from "../../util/messageguards";
import { mapLimit } from "../../util/common";
import { error } from "../../util/debug";

function isPictureRequest(value: unknown): value is PictureRequest {
	return isRecord(value) && typeof value.texture === "string" && isOptionalString(value.have);
}

// GfxPreview differs from the loader previews only in that it parses the .gfx content directly
// (no Loader), so it extends UpdateablePreviewBase and renders via a plain function. Edits push an
// in-place updateBody message to the webview instead of reassigning webview.html, and the shared
// base handles the hash-skip, capability tracking and hidden-panel flush. Pictures go to the page
// only as it asks for them.
export class GfxPreview extends UpdateablePreviewBase {
	// The token of each texture as the page was last sent it, to see at a render whether its file
	// changed. Only what the reader scrolled to is here.
	private readonly sentTokens = new Map<string, string>();
	private pictureRevision = 0;

	constructor(uri: vscode.Uri, panel: vscode.WebviewPanel, browserSmoke = false) {
		super(uri, panel, browserSmoke);
		this.subscriptions.push(panel.webview.onDidReceiveMessage((msg: unknown) => {
			void this.sendPictures(msg).catch(error);
		}));
	}

	protected async renderContent(
		document: vscode.TextDocument,
		uri: vscode.Uri,
		webview: vscode.Webview,
	): Promise<LoaderRender> {
		await this.checkSentPictures();
		return renderGfxFile(document.getText(), uri, webview, this.pictureRevision);
	}

	private async checkSentPictures(): Promise<void> {
		let changed = false;
		await mapLimit([...this.sentTokens], 8, async ([texture, token]) => {
			if (await textureToken(texture) !== token) {
				// The page asks again for what it shows, which records the new token.
				this.sentTokens.delete(texture);
				changed = true;
			}
		});
		if (changed) {
			this.pictureRevision++;
		}
	}

	private async sendPictures(msg: unknown): Promise<void> {
		if (!isRecord(msg) || msg.command !== "requestPictures" || typeof msg.id !== "string" || !Array.isArray(msg.textures)) {
			return;
		}
		const pictures = await loadPictures(msg.textures.slice(0, maxTexturesPerRequest).filter(isPictureRequest));
		if (this.isDisposed) {
			return;
		}
		for (const { texture, token } of pictures) {
			this.sentTokens.set(texture, token);
		}
		await this.panel.webview.postMessage({ type: "pictures", id: msg.id, pictures });
	}
}

export const gfxPreviewDef = definePreview({
	type: "gfx",
	displayName: () => localize("preview.type.gfx", "Sprites (*.gfx)"),
	previewConstructor: GfxPreview,
});
