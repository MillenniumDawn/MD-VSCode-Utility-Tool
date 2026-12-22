import type * as vscode from 'vscode';
import { localize } from '../../util/i18n';
import { EventPictures, renderEventFile } from './contentbuilder';
import { definePreview } from '../definition';
import { loaderPreview, LoaderRender, RenderContentOptions } from '../loaderpreview';
import { EventsLoader } from './loader';
import { getSpriteByGfxName } from '../../util/image/imagecache';
import { error } from '../../util/debug';

// previewLocalisation changes the text in the payload; localisationIndex changes whether
// there is any text to show and so whether the localisation toggle is offered at all;
// gfxIndex changes which pictures resolve, and so whether the picture toggle is.
class EventPreview extends loaderPreview(EventsLoader, renderEventFile, ['previewLocalisation', 'localisationIndex', 'gfxIndex']) {
    // Of the latest render, set before the base posts it, so the page cannot ask ahead of this.
    private pictures: EventPictures | undefined;

    protected override onPageMessage(msg: Record<string, unknown>): void {
        if (msg.command === 'eventPicture' && typeof msg.key === 'string') {
            void this.sendPicture(msg.key).catch(error);
        }
    }

    protected override async renderContent(
        document: vscode.TextDocument,
        uri: vscode.Uri,
        webview: vscode.Webview,
        options?: RenderContentOptions,
    ): Promise<LoaderRender> {
        const rendered: LoaderRender & { pictures?: EventPictures } = await super.renderContent(document, uri, webview, options);
        this.pictures = typeof rendered === 'string' ? undefined : rendered.pictures;
        return rendered;
    }

    // Decodes the one picture the reader is hovering.
    private async sendPicture(key: string): Promise<void> {
        const pictures = this.pictures;
        if (this.isDisposed || !pictures?.keys.has(key)) {
            return;
        }

        const name = key.slice(0, key.lastIndexOf('@'));
        const sprite = await getSpriteByGfxName(name, pictures.gfxFiles);
        // An edit while decoding may have moved the page on to another version of this picture.
        if (this.isDisposed || !this.pictures?.keys.has(key)) {
            return;
        }
        await this.panel.webview.postMessage({ type: 'eventPicture', key, uri: sprite?.image.uri ?? null });
    }
}

export const eventPreviewDef = definePreview({
    type: 'event',
    displayName: () => localize('preview.type.event', 'Event tree (events/*.txt)'),
    previewConstructor: EventPreview,
});
