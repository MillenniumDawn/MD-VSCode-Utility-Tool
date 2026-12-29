import type * as vscode from 'vscode';
import { host } from './host';
import { contextContainer } from '../context';
import { StyleTable } from './styletable';
import { forceError, randomString, jsonForScript } from './common';
import { htmlEscape } from './escape';
import { localize } from './i18n';
import { getFlags } from './featureflags';
import { iconClassOf } from '../previewdef/toolbaricons';

export interface DynamicScript {
    content: string;
    // Optional id for an inline <style>, so the webview can address it later and refresh its
    // textContent in place (e.g. LoaderPreview's updateBody path) instead of a full reload.
    id?: string;
}

export interface NonceOnly {
    nonce: string;
}

// Inline script exposing the previewed file's URI to the webview as window.previewedFileUri.
export function previewedFileUriScript(uri: vscode.Uri): DynamicScript {
    return { content: `window.previewedFileUri = "${uri.toString()}";` };
}

// What a bare mouse wheel does in a preview, as window.previewWheel. It goes in here rather than in
// each contentbuilder because the zoom it steers lives in the webview code every preview shares, so
// one copy in the one function they all build their HTML through is the whole of it. Stringified so
// a value that is not one of the three (a test stub's bare configuration object has none) cannot
// reach the page as anything but a string, and read back as "scroll" there. jsonForScript, not
// JSON.stringify: the value is whatever the workspace settings say it is, and a string holding
// `</script` would otherwise end the inline script.
function previewWheelScript(): DynamicScript {
    return { content: `window.previewWheel = ${jsonForScript(getFlags().previewWheel ?? 'scroll')};` };
}

export interface HtmlOptions {
    /**
     * Whether the body's whitespace is collapsed on the way out. On by default. A caller that has
     * already collapsed the expensive part of its markup turns it off rather than paying for a
     * second scan of the same string.
     */
    collapseWhitespace?: boolean;
}

export function html(webview: vscode.Webview, body: string, scripts: (string | DynamicScript)[], styles?: (string | StyleTable | DynamicScript | NonceOnly)[], options?: HtmlOptions): string {
    const preparedScripts = [previewWheelScript(), ...scripts].map<[string, string]>(script => {
        if (typeof script === 'string') {
            const uri = contextContainer.current ?
                webview.asWebviewUri(host().Uri.joinPath(contextContainer.current.extensionUri, 'static/' + script)) :
                "";
            return [
                `<script src="${uri}"></script>`,
                '',
            ];
        } else {
            const nonce = randomString(32);
            return [
                `<script nonce="${nonce}">${script.content}</script>`,
                `'nonce-${nonce}'`,
            ];
        }
    });

    // Styles are allowed with 'unsafe-inline' rather than per-element nonces: grid items and
    // connection lines carry their geometry in a style attribute, which a nonce cannot whitelist,
    // and a browser ignores 'unsafe-inline' the moment a nonce sits next to it in the directive.
    // The nonce attributes on the <style> elements are kept for the webviews that address them.
    const preparedStyles = styles === undefined ? [] :
        styles.map<string>(style => {
            const nonce = randomString(32);
            if (style instanceof StyleTable) {
                return style.toStyleElement(nonce);
            } else if (typeof style === 'object') {
                if ('nonce' in style) {
                    return '';
                } else {
                    return `<style${style.id ? ` id="${style.id}"` : ''} nonce="${nonce}">${style.content}</style>`;
                }
            } else {
                const uri = contextContainer.current ?
                    webview.asWebviewUri(host().Uri.joinPath(contextContainer.current.extensionUri, 'static/' + style)) :
                    "";
                return `<link rel="stylesheet" href="${uri}"/>`;
            }
        });

    return `
<!DOCTYPE html>
<html>
    <head>
        <meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy" content="
            default-src 'none';
            style-src 'unsafe-inline' ${webview.cspSource};
            script-src ${preparedScripts.map(v => v[1]).filter(v => v.length > 0).join(' ')} ${webview.cspSource};
            img-src data: blob: ${webview.cspSource};
            font-src ${webview.cspSource};
            form-action 'none';
        ">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        ${preparedScripts.map(v => v[0]).join('')}
        ${preparedStyles.join('')}
    </head>
    <body>${options?.collapseWhitespace === false ? body : body.replace(/\s\s+/g, ' ')}</body>
</html>
`;
}

/**
 * Standalone loading shell shown in a preview webview while its content is being
 * built. Renders a centered spinner with a status line that listens for `progress`
 * messages (`{ type: 'progress', message, current, total }`) so previewers that
 * report progress can update the text and counter; previewers that don't simply
 * keep the initial message while the spinner animates.
 *
 * This is a self-contained HTML document assigned directly to `webview.html`
 * (not routed through `html()`). It loads nothing from outside, so its policy allows
 * only its own <style> and <script>, each by nonce.
 */
export function loadingShellHtml(message?: string): string {
    const initialText = htmlEscape(message ?? localize('preview.loading', 'Loading preview...'));
    const nonce = randomString(32);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none';">
<style nonce="${nonce}">
    html, body { margin: 0; padding: 0; height: 100%; background: var(--vscode-editor-background); }
    .preview-loading {
        position: fixed; inset: 0;
        display: flex; flex-direction: column;
        align-items: center; justify-content: center;
        gap: 16px;
        font: 13px var(--vscode-font-family);
        color: var(--vscode-foreground);
    }
    .preview-spinner {
        width: 32px; height: 32px;
        border-radius: 50%;
        border: 3px solid var(--vscode-progressBar-background, var(--vscode-foreground, #888));
        border-top-color: transparent;
        animation: preview-spin 0.9s linear infinite;
    }
    .preview-status { opacity: 0.85; text-align: center; max-width: 80%; }
    .preview-counter { opacity: 0.6; margin-left: 6px; font-variant-numeric: tabular-nums; }
    @keyframes preview-spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div class="preview-loading" role="status" aria-live="polite">
    <div class="preview-spinner" aria-hidden="true"></div>
    <div class="preview-status"><span id="loading-message">${initialText}</span><span id="loading-counter" class="preview-counter"></span></div>
</div>
<script nonce="${nonce}">
(function () {
    var msgEl = document.getElementById('loading-message');
    var counterEl = document.getElementById('loading-counter');
    window.addEventListener('message', function (event) {
        var data = event.data;
        if (!data || data.type !== 'progress') return;
        if (typeof data.message === 'string' && msgEl) {
            msgEl.textContent = data.message;
        }
        if (counterEl) {
            if (typeof data.current === 'number' && typeof data.total === 'number' && data.total > 0) {
                counterEl.textContent = '(' + data.current + '/' + data.total + ')';
            } else {
                counterEl.textContent = '';
            }
        }
    });
})();
</script>
</body>
</html>`;
}

/**
 * The body of the page a preview shows when it could not render: the word "Error" and whatever was
 * thrown, escaped.
 *
 * Every preview had its own copy of this line, eight in all, split across two formatting
 * conventions so a plain text search did not even find them together.
 */
export function errorPageContent(cause: unknown): string {
    return `${localize('error', 'Error')}: <br/>  <pre>${htmlEscape(forceError(cause).toString())}</pre>`;
}

/**
 * The click handler behind the Retry button: posts the `reload` message PreviewBase already
 * handles. Inline rather than through common.js, because the error page ships no bundle.
 */
function reloadButtonScript(buttonId: string): DynamicScript {
    return {
        content: `document.addEventListener('DOMContentLoaded', function () {
            var api = acquireVsCodeApi();
            var btn = document.getElementById('${buttonId}');
            if (btn) { btn.addEventListener('click', function(){ api.postMessage({ command: 'reload' }); }); }
        }, { once: true });`,
    };
}

/**
 * The whole error page, for the previews that render one through `html()`. The DDS viewer assigns
 * the body directly and so uses {@link errorPageContent} on its own.
 *
 * Carries a Retry button, so a transient failure can be cleared without editing the file or
 * reopening the preview. `title` is for the caller that leads with an explanation of its own, like
 * the focus tree's slow-render panel.
 */
export function errorPage(webview: vscode.Webview, uri: vscode.Uri, cause: unknown, title?: string): string {
    const buttonId = 'preview-reload';
    const heading = title === undefined ? '' : `<p>${htmlEscape(title)}</p>`;
    const body = `<div style="padding:16px; font:13px var(--vscode-font-family); color:var(--vscode-foreground);">
        ${heading}
        <p>${errorPageContent(cause)}</p>
        <button id="${buttonId}" type="button"><i class="${iconClassOf('refresh')}" aria-hidden="true"></i> ${htmlEscape(localize('focustree.reload', 'Reload'))}</button>
    </div>`;
    return html(webview, body, [previewedFileUriScript(uri), reloadButtonScript(buttonId)], ['codicon.css']);
}

export { htmlEscape, escapeAttr } from './escape';
