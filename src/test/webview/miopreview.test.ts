import { takePostedMessages, loadEntrypoint, useEntrypoint } from './setup';
import * as assert from 'assert';
import { GridBoxItem } from '../../util/hoi4gui/gridboxcommon';
import { MioTrait } from '../../previewdef/mio/schema';
import { warningBoxClass, warningEntryClass } from '../../util/hoi4gui/warningstyles';
import { traceDimClass, traceLineClass } from '../../util/hoi4gui/tracestyles';
import { getState } from '../../../webviewsrc/util/common';

function trait(id: string, x: number, y: number, allParents: string[] = []): MioTrait {
    return {
        id, name: id + '_name', icon: undefined,
        anyParent: [], allParents, exclusive: [], parent: undefined,
        x, y, relativePositionId: undefined,
        visible: true, hasVisible: false, available: true, hasAvailable: false, specialTraitBackground: false,
        effects: [], token: undefined,
        file: 'common/military_industrial_organization/organizations/test.txt',
        sourceMioId: 'mio_test',
    };
}

// The payload the host renders into the page, including window.previewOptions -- how the host hands
// back the toolbar positions the reader last chose. "Show grid" is stored on here, against its own
// default of off, so the rendering suite proves the stored value is what wins.
//
// Installed twice: once before the require below, because miopreview.ts reads the toggles and the
// organization list at module scope; and again when the page is rendered, so the suite draws from
// its own payload whatever another file left on the shared window.
const hostileCondition = `has_country_flag = "x'"><img src=x onerror=alert(1)>"`;

function installPayload(): void {
    (global as any).window.mios = [{
        id: 'mio_test',
        // beta and gamma both take alpha as their parent, so tracing one has a line to light and a
        // line to dim.
        traits: { alpha: trait('alpha', 0, 1), beta: trait('beta', 1, 0, ['alpha']), gamma: trait('gamma', 2, 2, ['alpha']) },
        textHeaders: [],
        // A trigger as a mod could write it, with the characters that would break out of the
        // option markup the filter lists it in.
        conditionExprs: [{ scopeName: 'ROOT', nodeContent: hostileCondition }],
        warnings: [{ text: 'Parent alpha of trait beta is not positioned above it.', source: 'beta', relatedSources: ['alpha'] }],
    }];
    const card = (id: string) => `<div class="navigator" start="1" end="2" title="${id}">${id}</div>`;
    (global as any).window.renderedTrait = { mio_test: { alpha: card('alpha'), beta: card('beta'), gamma: card('gamma') } };
    (global as any).window.renderedHeaders = { mio_test: '' };
    (global as any).window.gridBox = {
        position: { x: { _value: 50 }, y: { _value: 50 } },
        format: { _name: 'up' },
        size: { width: { _value: 87 } },
        slotsize: { width: { _value: 87 }, height: { _value: 117 } },
    };
    (global as any).window.xGridSize = 87;
    (global as any).window.previewOptions = { 'mio.showGrid': true };
}

installPayload();

// The shell the host renders. Installed from the rendering suite's before hook rather than at module
// scope: every webview test file shares one jsdom document, and writing body.innerHTML here would
// clobber whichever other file's fixture happened to load after this one.
const shellHtml = `
    <div class="toolbar-outer"><div class="toolbar">
        <div id="mio-select-container">
            <div class="select-container">
                <select id="mios" class="select multiple-select" tabindex="0" role="combobox">
                    <option value="0">mio_test</option>
                </select>
            </div>
        </div>
        <div id="condition-container">
            <div class="select-container">
                <div id="conditions" class="select multiple-select" tabindex="0" role="combobox">
                    <span class="value"></span>
                </div>
            </div>
        </div>
        <label for="show-included-traits">Show inherited traits</label>
        <input type="checkbox" id="show-included-traits">
        <label for="show-grid">Show grid</label>
        <input type="checkbox" id="show-grid">
        <label for="show-overlaps">Show overlapping traits</label>
        <input type="checkbox" id="show-overlaps">
        <div class="toolbar-actions">
            <button id="show-warnings" type="button" aria-pressed="false"><i class="codicon codicon-warning"></i></button>
            <button id="toggle-warning-markers" type="button" aria-pressed="true"><i class="codicon codicon-circle-large-filled"></i></button>
            <button id="copy-warnings" type="button"><i class="codicon codicon-copy"></i></button>
            <div id="trace-status-container" style="display:none">
                <span id="trace-status"></span>
                <button id="clear-trace" type="button"><i class="codicon codicon-close"></i></button>
            </div>
        </div>
    </div></div>
    <div id="dragger"></div>
    <div id="miopreviewcontent"><div id="miopreviewplaceholder"></div></div>
    <div id="warnings-container" style="display:none"><div id="warnings"></div></div>`;

const { module: { findOverlaps }, listeners } = loadEntrypoint(
    () => require('../../../webviewsrc/miopreview') as typeof import('../../../webviewsrc/miopreview'),
);
// The organizations the page read at load, which is what every rebuild draws from.
const pageMios: any[] = (global as any).window.mios;

function item(id: string, gridX: number, gridY: number): GridBoxItem {
    return { id, gridX, gridY, connections: [] };
}

describe('webview/miopreview findOverlaps', () => {
    it('returns nothing when every trait has its own slot', () => {
        assert.deepStrictEqual(findOverlaps([item('a', 0, 0), item('b', 1, 0), item('c', 0, 1)]), []);
    });

    it('reports a cell holding two traits', () => {
        assert.deepStrictEqual(findOverlaps([item('a', 3, 2), item('b', 3, 2)]), [{ x: 3, y: 2, count: 2 }]);
    });

    it('counts every trait stacked on the same cell', () => {
        assert.deepStrictEqual(
            findOverlaps([item('a', 1, 1), item('b', 1, 1), item('c', 1, 1)]),
            [{ x: 1, y: 1, count: 3 }]);
    });

    it('reports each colliding cell separately and leaves clean cells out', () => {
        const overlaps = findOverlaps([
            item('a', 0, 0), item('b', 0, 0),
            item('c', 2, 0),
            item('d', 4, 5), item('e', 4, 5),
        ]);

        assert.deepStrictEqual(overlaps, [{ x: 0, y: 0, count: 2 }, { x: 4, y: 5, count: 2 }]);
    });

    it('does not confuse a shared x or a shared y with a collision', () => {
        assert.deepStrictEqual(findOverlaps([item('a', 2, 0), item('b', 2, 1), item('c', 3, 1)]), []);
    });

    it('handles negative columns, which the preview supports', () => {
        assert.deepStrictEqual(findOverlaps([item('a', -1, 0), item('b', -1, 0)]), [{ x: -1, y: 0, count: 2 }]);
    });

    it('returns nothing for an empty tree', () => {
        assert.deepStrictEqual(findOverlaps([]), []);
    });
});

// The toolbar as the reader meets it: wired into the page, not a detached element a builder handed
// back. buildContent is async, so every step waits a macrotask for it to settle.
describe('webview/miopreview rendering', () => {
    useEntrypoint(listeners);

    function placeholder(): HTMLElement {
        const element = document.getElementById('miopreviewplaceholder');
        assert.ok(element, 'expected the shell placeholder element');
        return element!;
    }

    function checkbox(id: string): HTMLInputElement {
        const input = document.getElementById(id) as HTMLInputElement | null;
        assert.ok(input, `expected the ${id} checkbox`);
        return input!;
    }

    const settled = () => new Promise(resolve => setTimeout(resolve, 0));

    let previousBody = '';

    before(async () => {
        previousBody = document.body.innerHTML;
        installPayload();
        document.body.innerHTML = shellHtml;
        // The module binds its toolbar and its renderer to window load, as the webview does.
        window.dispatchEvent(new (window as any).Event('load'));
        await settled();
        takePostedMessages();
    });

    after(() => {
        document.body.innerHTML = previousBody;
    });

    it('keeps locked traits visible and updates availability through the wired condition control', async () => {
        const alpha = pageMios[0].traits.alpha;
        const original = { ...alpha };
        alpha.hasAvailable = true;
        alpha.available = pageMios[0].conditionExprs[0];
        const conditions = document.getElementById('conditions')!;
        try {
            document.getElementById('show-grid')!.dispatchEvent(new (window as any).Event('change'));
            await settled();
            let card = document.getElementById('trait_alpha')!;
            assert.strictEqual(card.dataset.available, 'false');
            assert.strictEqual(card.querySelector('.mio-availability')!.textContent, 'Unavailable');
            assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            (document.querySelector('ul.select-dropdown li') as HTMLElement).click();
            await settled();
            card = document.getElementById('trait_alpha')!;
            // Clear of a two-line name hanging down from the row above.
            assert.strictEqual(card.querySelector<HTMLElement>('.mio-availability')!.style.top, '12px');
            assert.strictEqual(card.dataset.available, 'true');
            assert.strictEqual(card.querySelector('.mio-availability')!.textContent, 'Available');
            assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
            (document.querySelector('ul.select-dropdown li') as HTMLElement).click();
            await settled();
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
        } finally {
            Object.assign(alpha, original);
            document.getElementById('show-grid')!.dispatchEvent(new (window as any).Event('change'));
            await settled();
            takePostedMessages();
        }
    });

    it('draws the tree the payload describes', () => {
        assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
    });

    it('gives each trait slot the room its row leaves the name', async () => {
        const mio = pageMios[0];
        const original = mio.traits;
        const redraw = async () => {
            document.getElementById('show-grid')!.dispatchEvent(new (window as any).Event('change'));
            await settled();
        };
        try {
            mio.traits = { alpha: trait('alpha', 0, 0), beta: trait('beta', 1, 0), gamma: trait('gamma', 2, 2) };
            await redraw();
            assert.deepStrictEqual(
                ['alpha', 'beta', 'gamma'].map(id => document.getElementById(`trait_${id}`)!.style.getPropertyValue('--grid-name-width')),
                ['81px', '81px', '255px'],
            );
        } finally {
            mio.traits = original;
            await redraw();
            takePostedMessages();
        }
    });

    it('keeps relative positions and grid bounds for hidden, missing and circular anchors', async () => {
        const mio = pageMios[0];
        const original = mio.traits;
        const cards = (window as any).renderedTrait;
        const originalCards = cards[mio.id];
        try {
            mio.traits = {
                hidden: { ...trait('hidden', -4, 9), hasVisible: true, visible: false },
                child: { ...trait('child', 5, -2), relativePositionId: 'hidden' },
                lone: { ...trait('lone', 2, 1), relativePositionId: 'missing' },
                a: { ...trait('a', 2, 0), relativePositionId: 'b' },
                b: { ...trait('b', 0, 2), relativePositionId: 'a' },
            };
            cards[mio.id] = Object.fromEntries(Object.keys(mio.traits).map(id => [id, '{{position}}']));
            pushUpdate();
            await settled();
            assert.strictEqual(document.getElementById('trait_hidden'), null);
            assert.deepStrictEqual(['child', 'lone', 'a', 'b'].map(id => document.getElementById('trait_' + id)?.textContent?.trim()),
                ['1, 7', '2, 1', '2, 2', '0, 2']);
            const line = placeholder().querySelector('.st-mio-grid-line')!;
            assert.strictEqual(window.getComputedStyle(line).height, '1170px');
            assert.strictEqual(window.getComputedStyle(line.parentElement!).left, '398px');
        } finally {
            mio.traits = original;
            cards[mio.id] = originalCards;
            pushUpdate();
            await settled();
        }
    });

    // Both ends of the warning are marked, and say why on hover.
    it('marks the traits a warning names, with the warning on their tooltip', () => {
        for (const id of ['alpha', 'beta']) {
            const node = document.getElementById('trait_' + id)!;
            assert.ok(node.querySelector('.' + warningBoxClass), `expected a marker on ${id}`);
            const title = (node.querySelector('.navigator') as HTMLElement).title;
            assert.ok(title.includes('⚠ Parent alpha of trait beta is not positioned above it.'), title);
        }
        assert.strictEqual(document.getElementById('trait_gamma')!.querySelector('.' + warningBoxClass), null);
    });

    it('hides and shows the markers from the toolbar', () => {
        const button = document.getElementById('toggle-warning-markers')!;
        const marker = () => document.getElementById('trait_beta')!.querySelector('.' + warningBoxClass) as HTMLElement;
        button.click();
        assert.strictEqual(marker().style.display, 'none');
        assert.strictEqual(button.getAttribute('aria-pressed'), 'false');
        button.click();
        assert.strictEqual(marker().style.display, 'block');
    });

    it('lists the warnings in the panel the toolbar opens', () => {
        const container = document.getElementById('warnings-container')!;
        const entries = container.querySelectorAll('.' + warningEntryClass);
        assert.deepStrictEqual([...entries].map(e => e.textContent), [
            '[beta] Parent alpha of trait beta is not positioned above it.',
        ]);

        document.getElementById('show-warnings')!.click();
        assert.strictEqual(container.style.display, 'block');
        // An entry closes the panel to show the trait it is about. jsdom does no layout, so the
        // scroll is caught on the element.
        let scrolled = false;
        document.getElementById('trait_beta')!.scrollIntoView = () => { scrolled = true; };
        (entries[0] as HTMLElement).click();
        assert.strictEqual(container.style.display, 'none');
        assert.ok(scrolled, 'expected the entry to scroll its trait into view');
    });

    it('sends the warnings of the organization on screen to the host to copy', () => {
        takePostedMessages();
        document.getElementById('copy-warnings')!.click();
        assert.deepStrictEqual(takePostedMessages(), [{
            command: 'copyWarnings',
            treeId: 'mio_test',
            warnings: [{ source: 'beta', text: 'Parent alpha of trait beta is not positioned above it.' }],
        }]);
    });

    it('traces the parent lines of a shift+clicked trait, without jumping to its definition', () => {
        takePostedMessages();
        const navigator = document.getElementById('trait_beta')!.querySelector('.navigator') as HTMLElement;
        navigator.dispatchEvent(new (window as any).MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));

        assert.deepStrictEqual(takePostedMessages(), [], 'a traced click must not navigate');
        const lines = [...placeholder().querySelectorAll('[data-conn-from]')] as HTMLElement[];
        const lit = lines.filter(l => l.classList.contains(traceLineClass));
        assert.ok(lit.length > 0, 'expected the parent line of beta to be lit');
        assert.ok(lit.every(l => l.dataset.connFrom === 'beta'));
        const gammaLines = lines.filter(l => l.dataset.connFrom === 'gamma');
        assert.ok(gammaLines.length > 0 && gammaLines.every(l => l.classList.contains(traceDimClass)));
        assert.strictEqual(document.getElementById('trace-status')!.textContent, 'Tracing: beta');
        assert.strictEqual(document.getElementById('trace-status-container')!.style.display, 'flex');
    });

    it('clears the trace on Escape', () => {
        window.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Escape' }));
        assert.strictEqual(placeholder().querySelectorAll('.' + traceLineClass + ', .' + traceDimClass).length, 0);
        assert.strictEqual(document.getElementById('trace-status-container')!.style.display, 'none');
    });

    it('still jumps to the definition on a plain click', () => {
        takePostedMessages();
        (document.getElementById('trait_beta')!.querySelector('.navigator') as HTMLElement).click();
        assert.deepStrictEqual(takePostedMessages(), [{ command: 'navigate', start: 1, end: 2, file: undefined }]);
    });

    // The condition filter lists trigger text straight from the mod. It has to come out as the
    // text it went in as, not as markup the page then runs.
    it('lists a condition as text, however it is written', () => {
        const select = document.getElementById('conditions');
        assert.ok(select, 'expected the condition select');
        const options = select!.querySelectorAll('.option');
        assert.strictEqual(options.length, 1);
        assert.strictEqual(options[0].getAttribute('value'), `ROOT!|${hostileCondition}`);
        assert.strictEqual(options[0].textContent, `[ROOT]${hostileCondition}`);
        assert.strictEqual(select!.querySelector('img'), null);
    });

    // The grid defaults to off, so a grid on screen can only have come from the stored option.
    it('restores a toggle the host had stored, against the toggle own default', () => {
        assert.ok(placeholder().querySelector('.st-mio-grid-line'), 'expected the stored grid overlay');
        assert.strictEqual(checkbox('show-grid').checked, true);
    });

    // enableCheckboxes builds the widget from the unrestored value, so without the sync the box the
    // reader actually sees -- and what a screen reader announces -- disagrees with the grid on screen.
    it('puts the codicon widget over the box in step with the restored value', () => {
        const widget = checkbox('show-grid').nextElementSibling?.querySelector('.checkbox-container');
        assert.ok(widget, 'expected the widget Checkbox.init inserted after the input');
        assert.strictEqual(widget!.getAttribute('aria-checked'), 'true');
    });

    // A toggle nothing was stored for keeps the default it has always had.
    it('leaves a toggle the host stored nothing for on its default', () => {
        assert.strictEqual(checkbox('show-included-traits').checked, true);
        assert.strictEqual(checkbox('show-overlaps').checked, true);
    });

    it('sends a click to the host so the position outlives the panel, and redraws', async () => {
        const input = checkbox('show-grid');
        input.checked = false;
        input.dispatchEvent(new (window as any).Event('change'));
        await settled();

        assert.deepStrictEqual(takePostedMessages(), [
            { command: 'setPreviewOption', key: 'mio.showGrid', value: false },
        ]);
        assert.strictEqual(placeholder().querySelector('.st-mio-grid-line'), null);
    });

    // Two toggles in quick succession start two builds before either finishes; only the newer one
    // may write, or the older markup can land last and stay on screen.
    it('discards a build a newer one superseded', async () => {
        const element = placeholder();
        const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Object.getPrototypeOf(element)), 'innerHTML')
            ?? Object.getOwnPropertyDescriptor((window as any).Element.prototype, 'innerHTML')!;
        let writes = 0;
        Object.defineProperty(element, 'innerHTML', {
            configurable: true,
            get() { return descriptor.get!.call(this); },
            set(value: string) { writes++; descriptor.set!.call(this, value); },
        });
        try {
            const input = checkbox('show-grid');
            input.checked = true;
            input.dispatchEvent(new (window as any).Event('change'));
            input.checked = false;
            input.dispatchEvent(new (window as any).Event('change'));
            await settled();
        } finally {
            delete (element as any).innerHTML;
        }
        takePostedMessages();

        assert.strictEqual(writes, 1);
        assert.strictEqual(placeholder().querySelector('.st-mio-grid-line'), null);
        assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
    });

    // MIO tokens may be constructor or __proto__, and a warning can name them. Filed on a plain
    // object, their warning texts reached an inherited member and threw before the panel was filled
    // or the trace put back.
    it('fills the panel and keeps the trace when a warning names constructor or __proto__', async () => {
        const mio = pageMios[0];
        const savedTraits = mio.traits;
        const savedWarnings = mio.warnings;
        const renderedTraits = (global as any).window.renderedTrait.mio_test;
        const text = 'Mutually exclusive traits constructor and __proto__ are not on the same row.';
        const toggleGrid = async () => {
            const input = checkbox('show-grid');
            input.checked = !input.checked;
            input.dispatchEvent(new (window as any).Event('change'));
            await settled();
        };
        try {
            mio.traits = { ...savedTraits, constructor: trait('constructor', 3, 0) };
            mio.warnings = [...savedWarnings, { text, source: 'constructor', relatedSources: ['__proto__', 'beta'] }];
            renderedTraits.constructor = '<div class="navigator" start="3" end="4" title="constructor">constructor</div>';

            const navigator = document.getElementById('trait_beta')!.querySelector('.navigator') as HTMLElement;
            navigator.dispatchEvent(new (window as any).MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
            await toggleGrid();

            const entries = document.getElementById('warnings-container')!.querySelectorAll('.' + warningEntryClass);
            assert.deepStrictEqual([...entries].map(e => e.textContent), [
                '[beta] Parent alpha of trait beta is not positioned above it.',
                `[constructor] ${text}`,
            ]);
            const constructorNode = document.getElementById('trait_constructor')!;
            assert.ok(constructorNode.querySelector('.' + warningBoxClass), 'expected a marker on constructor');
            assert.ok((constructorNode.querySelector('.navigator') as HTMLElement).title.includes('⚠ ' + text));
            assert.ok((document.getElementById('trait_beta')!.querySelector('.navigator') as HTMLElement).title.includes('⚠ ' + text));
            const lit = [...placeholder().querySelectorAll('.' + traceLineClass)] as HTMLElement[];
            assert.ok(lit.length > 0 && lit.every(l => l.dataset.connFrom === 'beta'), 'expected the trace to survive the rebuild');
        } finally {
            window.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Escape' }));
            mio.traits = savedTraits;
            mio.warnings = savedWarnings;
            delete renderedTraits.constructor;
            await toggleGrid();
            takePostedMessages();
        }
    });

    it('keeps a picked condition for the next session', async () => {
        const conditions = document.getElementById('conditions')!;
        const toggleFirst = async () => {
            (document.querySelector('ul.select-dropdown li') as HTMLElement).click();
            await settled();
        };
        conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
        try {
            await toggleFirst();
            assert.deepStrictEqual(getState().selectedExprs, [{ scopeName: 'ROOT', nodeContent: hostileCondition }]);
        } finally {
            await toggleFirst();
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            takePostedMessages();
        }
        assert.deepStrictEqual(getState().selectedExprs, []);
    });

    function pushUpdate(styleCss?: string): void {
        window.dispatchEvent(new (window as any).MessageEvent('message', { data: { type: 'updateBody', styleCss, data: {} } }));
    }

    it('takes an update in place, with the stylesheet the host sends', async () => {
        document.body.insertAdjacentHTML('beforeend', '<style id="mio-server-styles"></style>');
        try {
            pushUpdate('.mio-new {}');
            await settled();

            assert.strictEqual(document.getElementById('mio-server-styles')!.textContent, '.mio-new {}');
            assert.deepStrictEqual(takePostedMessages(), []);
            assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
        } finally {
            document.getElementById('mio-server-styles')!.remove();
        }
    });

    it('asks for a reload when the page on screen has no tree to update', () => {
        const element = placeholder();
        element.remove();
        try {
            pushUpdate();
            assert.deepStrictEqual(takePostedMessages(), [{ command: 'reload' }]);
        } finally {
            document.getElementById('miopreviewcontent')!.appendChild(element);
        }
    });

    // Every full build renders the grid box once, before the stale-render guard can drop what a
    // superseded one produced, so counting those calls counts full buildContent runs. The page
    // looks the function up on the compiled module's exports each time it renders, so the patch
    // intercepts it. Installed around a single trigger and removed again, though the export is
    // shared.
    async function countBuilds(run: () => Promise<void>): Promise<number> {
        const gridbox = require('../../util/hoi4gui/gridboxcommon') as {
            renderGridBoxCommon: (...args: unknown[]) => unknown;
        };
        const original = gridbox.renderGridBoxCommon;
        let builds = 0;
        gridbox.renderGridBoxCommon = (...args: unknown[]) => {
            builds++;
            return original(...args);
        };
        try {
            await run();
        } finally {
            gridbox.renderGridBoxCommon = original;
        }
        return builds;
    }

    // Refreshing which options and selections the condition filter shows is not a pick by the
    // reader, so it must not start a build of its own: the same update used to rebuild the preview
    // once per sync it made.
    it('rebuilds once when the reader picks a condition', async () => {
        const conditions = document.getElementById('conditions')!;
        conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
        try {
            const item = document.querySelector('ul.select-dropdown li') as HTMLElement;
            const builds = await countBuilds(async () => {
                item.click();
                await settled();
            });
            assert.strictEqual(builds, 1);
            assert.deepStrictEqual(getState().selectedExprs, [{ scopeName: 'ROOT', nodeContent: hostileCondition }]);
        } finally {
            const item = document.querySelector('ul.select-dropdown li') as HTMLElement;
            await countBuilds(async () => {
                item.click();
                await settled();
            });
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            takePostedMessages();
        }
    });

    it('rebuilds once on an in-place update and keeps the picked condition', async () => {
        const conditions = document.getElementById('conditions')!;
        // Pick the filter first, so the update has something to preserve.
        conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
        try {
            (document.querySelector('ul.select-dropdown li') as HTMLElement).click();
            await settled();
            const builds = await countBuilds(async () => {
                pushUpdate();
                await settled();
            });
            assert.strictEqual(builds, 1);
            assert.deepStrictEqual(getState().selectedExprs, [{ scopeName: 'ROOT', nodeContent: hostileCondition }]);
            assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
        } finally {
            const item = document.querySelector('ul.select-dropdown li') as HTMLElement;
            item.click();
            await settled();
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            takePostedMessages();
        }
    });

    it('rebuilds once when another organization is picked and clears the condition filter', async () => {
        const conditions = document.getElementById('conditions')!;
        const mioSelect = document.getElementById('mios') as HTMLSelectElement;
        // Pick the filter first, so the organization change has something to clear.
        conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
        try {
            (document.querySelector('ul.select-dropdown li') as HTMLElement).click();
            await settled();
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            const builds = await countBuilds(async () => {
                mioSelect.dispatchEvent(new (window as any).Event('change'));
                await settled();
            });
            assert.strictEqual(builds, 1);
            assert.deepStrictEqual(getState().selectedExprs, []);
            assert.strictEqual(placeholder().querySelectorAll('.trait').length, 3);
        } finally {
            conditions.dispatchEvent(new (window as any).Event('mousedown', { cancelable: true }));
            takePostedMessages();
        }
    });
});
