import type * as vscode from "vscode";
import { localize } from "../../util/i18n";
import { CharacterPortraits, renderCharacterFile } from "./contentbuilder";
import { definePreview } from "../definition";
import { loaderPreview, LoaderRender, RenderContentOptions } from "../loaderpreview";
import { CharactersLoader, isSpriteName } from "./loader";
import { getImageByPath, getSpriteByGfxName } from "../../util/image/imagecache";
import { mapLimit } from "../../util/common";
import { error } from "../../util/debug";
import { maxPortraitsPerRequest, PortraitAnswer } from "./protocol";

// Caps how many DDS/TGA decodes one request runs at once, as the GFX preview does.
const decodeConcurrency = 8;

// previewLocalisation changes the text in the payload; localisationIndex changes whether
// there is any text to show, and so whether the localisation toggle is offered at all;
// gfxIndex changes which of the GFX_-named portraits resolve; characterTraitStructuralKeys
// changes which trait keys are drawn as modifier lines; modifierFormatFiles changes how modifier
// values read.
class CharacterPreview extends loaderPreview(CharactersLoader, renderCharacterFile, [
	"previewLocalisation",
	"localisationIndex",
	"gfxIndex",
	"characterTraitStructuralKeys",
	"modifierFormatFiles",
]) {
	// Of the latest render, set before the base posts it, so the page cannot ask ahead of this.
	private portraits: CharacterPortraits | undefined;

	protected override onPageMessage(msg: Record<string, unknown>): void {
		if (msg.command === "characterPortraits" && typeof msg.id === "string" && Array.isArray(msg.keys)) {
			const keys = msg.keys.filter((key): key is string => typeof key === "string").slice(0, maxPortraitsPerRequest);
			void this.sendPortraits(msg.id, keys).catch(error);
		}
	}

	protected override async renderContent(
		document: vscode.TextDocument,
		uri: vscode.Uri,
		webview: vscode.Webview,
		options?: RenderContentOptions,
	): Promise<LoaderRender> {
		const rendered: LoaderRender & { portraits?: CharacterPortraits } = await super.renderContent(document, uri, webview, options);
		this.portraits = typeof rendered === "string" ? undefined : rendered.portraits;
		return rendered;
	}

	// Decodes the portraits of the cards the reader has scrolled to. A key the latest render does
	// not carry belongs to an older page and is answered with nothing.
	private async sendPortraits(id: string, keys: string[]): Promise<void> {
		const portraits = this.portraits;
		if (this.isDisposed) {
			return;
		}
		const answers = await mapLimit(keys, decodeConcurrency, async (key): Promise<PortraitAnswer> => {
			if (!portraits?.keys.has(key)) {
				return { key, uri: null };
			}
			const chosen = key.slice(0, key.lastIndexOf("@"));
			try {
				const image = isSpriteName(chosen)
					? (await getSpriteByGfxName(chosen, portraits.gfxFiles))?.image
					: await getImageByPath(chosen);
				return { key, uri: image?.uri ?? null };
			} catch (e) {
				error(e);
				return { key, uri: null };
			}
		});
		if (this.isDisposed) {
			return;
		}
		await this.panel.webview.postMessage({ type: "characterPortraits", id, portraits: answers });
	}
}

export const characterPreviewDef = definePreview({
	type: "character",
	displayName: () => localize("preview.type.character", "Characters (common/characters/*.txt)"),
	previewConstructor: CharacterPreview,
});
