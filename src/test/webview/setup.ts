import { JSDOM, VirtualConsole } from 'jsdom';
import { setTryRunErrorReporter } from '../../../webviewsrc/util/tryRunError';

// Every error the page raised that nobody asked for. A root hook below turns these into failed tests.
const runtimeErrors: unknown[] = [];

setTryRunErrorReporter(error => runtimeErrors.push(error));

const virtualConsole = new VirtualConsole().forwardTo(console);
virtualConsole.on('jsdomError', (error: any) => {
    if (error.type === 'unhandled-exception') {
        runtimeErrors.push(error.cause ?? error);
    }
});

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://localhost',
    pretendToBeVisual: true,
    virtualConsole,
});

// jsdom lays nothing out: every element measures zero, and a text range can't be measured at all.
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();

// global window (no ts-expect-error)
(global as any).window = dom.window;
(global as any).document = dom.window.document;

// Everything the webview posted back to the host, newest last. A test that cares what a click did
// -- whether it asked the editor to navigate, say -- reads this instead of stubbing the api again
// after the module under test has already taken its handle. It is emptied before every test and
// after an entrypoint's delayed posts have come through in suite teardown.
export const postedMessages: any[] = [];

// What the page has posted since the test started, without clearing it.
export function recordedPosts(): any[] {
    return postedMessages.slice();
}

export function takePostedMessages(): any[] {
    return postedMessages.splice(0, postedMessages.length);
}

// A root hook: this module is imported from spec files, so mocha's globals exist while it loads.
beforeEach(function () {
    postedMessages.length = 0;
});

// The runtime errors raised since the last call, for a test that triggers one on purpose and asserts
// on it. Taking them is what keeps the root hooks from failing the test over them.
export function takeRuntimeErrors(): unknown[] {
    return runtimeErrors.splice(0, runtimeErrors.length);
}

function describeRuntimeError(error: unknown): string {
    if (error instanceof Error || (error && typeof error === 'object' && 'stack' in error)) {
        return String((error as Error).stack ?? (error as Error).message);
    }
    return typeof error === 'string' ? error : JSON.stringify(error);
}

function failOnRuntimeErrors(where: string): void {
    const errors = takeRuntimeErrors();
    if (errors.length > 0) {
        throw new Error(`Unexpected webview runtime error(s) ${where}:\n${errors.map(describeRuntimeError).join('\n')}`);
    }
}

afterEach(function () {
    failOnRuntimeErrors(`by "${this.currentTest?.fullTitle() ?? 'unknown test'}", its hooks, or anything that ran since the previous test (spec files loading, for the first)`);
});

after(function () {
    failOnRuntimeErrors('while loading the spec files or in the last hooks');
});

// The listeners a webview entrypoint adds to `window` while it loads, held back from the window so
// that one preview never handles another preview's `load` or `message`: every spec file shares this
// one window. A suite that drives the preview through window events attaches them for its duration.
export interface EntrypointListeners {
    attach(): void;
    detach(): void;
}

type RecordedListener = [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined];

export function loadEntrypoint<T>(load: () => T): { module: T; listeners: EntrypointListeners } {
    const recorded: RecordedListener[] = [];
    const originalAddEventListener = window.addEventListener;
    (window as any).addEventListener = (...args: RecordedListener) => {
        recorded.push(args);
    };
    let module: T;
    try {
        module = load();
    } finally {
        (window as any).addEventListener = originalAddEventListener;
    }

    // What the module added while attached -- a listener its load handler registers, say -- is
    // removed with the rest, so nothing it did outlives the suite.
    let attached: RecordedListener[] | undefined;
    const listeners: EntrypointListeners = {
        attach() {
            if (attached) {
                return;
            }
            const added: RecordedListener[] = [];
            attached = added;
            for (const args of recorded) {
                originalAddEventListener.apply(window, args);
                added.push(args);
            }
            (window as any).addEventListener = (...args: RecordedListener) => {
                originalAddEventListener.apply(window, args);
                added.push(args);
            };
        },
        detach() {
            if (!attached) {
                return;
            }
            (window as any).addEventListener = originalAddEventListener;
            for (const [type, listener, options] of attached) {
                window.removeEventListener(type, listener, options);
            }
            attached = undefined;
        },
    };
    return { module: module!, listeners };
}

// Attaches the entrypoint's listeners for the enclosing `describe`.
export function useEntrypoint(listeners: EntrypointListeners): void {
    before(() => listeners.attach());
    after(async () => {
        listeners.detach();
        // A page holds some posts back, such as a picture request for 30ms. Let them out here, or they
        // turn up in whichever test runs next.
        await new Promise(resolve => setTimeout(resolve, 50));
        postedMessages.length = 0;
    });
}

// Replaces window.setTimeout and window.clearTimeout with a clock that moves only on `advance`, so a
// test of a delay neither sleeps through it nor races it.
export function installWindowClock(): { advance: (ms: number) => void; restore: () => void } {
    const previousSetTimeout = window.setTimeout;
    const previousClearTimeout = window.clearTimeout;
    let now = 0;
    let nextId = 1;
    const timers = new Map<number, { due: number; callback: () => void }>();
    (window as any).setTimeout = (callback: () => void, delay = 0) => {
        const id = nextId++;
        timers.set(id, { due: now + Number(delay), callback });
        return id;
    };
    (window as any).clearTimeout = (id?: number) => {
        if (id !== undefined) {
            timers.delete(id);
        }
    };
    return {
        advance: (ms: number) => {
            const target = now + ms;
            while (true) {
                const next = [...timers.entries()]
                    .filter(([, timer]) => timer.due <= target)
                    .sort(([, a], [, b]) => a.due - b.due)[0];
                if (!next) {
                    break;
                }
                const [id, timer] = next;
                timers.delete(id);
                now = timer.due;
                timer.callback();
            }
            now = target;
        },
        restore: () => {
            (window as any).setTimeout = previousSetTimeout;
            (window as any).clearTimeout = previousClearTimeout;
        },
    };
}

// Resolves once jsdom has run the next animation frame. Callbacks run in the order they were
// requested, so anything the code under test queued before this call has already run.
export function nextFrame(): Promise<void> {
    return new Promise(resolve => window.requestAnimationFrame(() => resolve()));
}

// Mock acquireVsCodeApi for webview tests. The real `setState` replaces the persisted state
// wholesale, so this one does too. The object lives for the whole mocha run, so a test that needs
// a clean slate calls `resetWebviewState()` rather than relying on an earlier file to clear it.
const state: Record<string, any> = {};

export function resetWebviewState(): void {
    for (const key of Object.keys(state)) {
        delete state[key];
    }
}

(global as any).acquireVsCodeApi = () => ({
    postMessage: (message: any) => {
        postedMessages.push(message);
    },
    getState: () => state,
    setState: (s: Record<string, any>) => {
        // Copied first: the webview's own setState hands back the object getState returned.
        const next = { ...s };
        resetWebviewState();
        Object.assign(state, next);
    },
    // end of acquireVsCodeApi mock (no ts-expect-error)
});

// Provide browser globals that jsdom exposes on its window so that
// `new Event(...)`, `new MouseEvent(...)`, `new KeyboardEvent(...)` etc.
// work in test code the same way they do in a real browser.
for (const name of [
    'Event', 'MouseEvent', 'KeyboardEvent', 'FocusEvent',
    'PointerEvent', 'WheelEvent',
]) {
    (global as any)[name] = (dom.window as any)[name];
}

// jsdom has no 2d canvas: getContext("2d") returns null. Every canvas here gets a recording
// context instead, one per canvas, so a test can assert what was drawn, in order.
export interface CanvasCall {
    method: string;
    args: unknown[];
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
    font: string;
    imageSmoothingEnabled: boolean;
}

const recordedCanvasMethods = [
    'fillRect', 'strokeRect', 'clearRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fill',
    'fillText', 'drawImage', 'putImageData', 'save', 'restore',
];

export function recordingCanvasContext(): { canvasContext: any; calls: CanvasCall[] } {
    const calls: CanvasCall[] = [];
    const canvasContext: any = {
        fillStyle: '',
        strokeStyle: '',
        font: '',
        textAlign: '',
        textBaseline: '',
        lineWidth: 0,
        globalAlpha: 1,
        imageSmoothingEnabled: true,
        measureText: () => ({ width: 0 }),
        createImageData: (width: number, height: number) => ({
            width,
            height,
            data: new Uint8ClampedArray(width * height * 4),
        }),
    };
    for (const method of recordedCanvasMethods) {
        canvasContext[method] = (...args: unknown[]) => {
            calls.push({
                method,
                args,
                fillStyle: canvasContext.fillStyle,
                strokeStyle: canvasContext.strokeStyle,
                lineWidth: canvasContext.lineWidth,
                font: canvasContext.font,
                imageSmoothingEnabled: canvasContext.imageSmoothingEnabled,
            });
        };
    }
    return { canvasContext, calls };
}

const canvasContexts = new WeakMap<object, { canvasContext: any; calls: CanvasCall[] }>();

(dom.window as any).HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') {
        return null;
    }
    let recording = canvasContexts.get(this);
    if (!recording) {
        recording = recordingCanvasContext();
        recording.canvasContext.canvas = this;
        canvasContexts.set(this, recording);
    }
    return recording.canvasContext;
};

// What was drawn on this canvas so far, oldest first.
export function canvasCalls(canvas: HTMLCanvasElement): CanvasCall[] {
    return canvasContexts.get(canvas)?.calls ?? [];
}

export function takeCanvasCalls(canvas: HTMLCanvasElement): CanvasCall[] {
    const calls = canvasContexts.get(canvas)?.calls;
    return calls ? calls.splice(0, calls.length) : [];
}

// Mock i18n table for feLocalize tests
(dom.window as any).__i18ntable = {
    'test.key': 'Translated value',
    'combobox.noselection': '(No selection)',
    'combobox.all': '(All)',
    'combobox.multiple': '{0} (+{1})',
};
