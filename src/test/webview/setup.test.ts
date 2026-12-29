import { loadEntrypoint, recordedPosts, takeRuntimeErrors, useEntrypoint } from './setup';
import * as assert from 'assert';

// The root hooks in ./setup only fail a test over a thrown listener if jsdom reports it under the name
// setup listens for. A jsdom upgrade that renamed it would switch the check off without a sound.
describe('webview test setup', function () {
    it('records an exception a window listener throws', function () {
        const listener = () => { throw new Error('listener fail'); };
        const originalConsoleError = console.error;
        console.error = () => undefined;
        window.addEventListener('setup-test', listener);
        try {
            window.dispatchEvent(new Event('setup-test'));
        } finally {
            window.removeEventListener('setup-test', listener);
            console.error = originalConsoleError;
        }

        assert.deepStrictEqual(takeRuntimeErrors().map(e => (e as Error).message), ['listener fail']);
    });
});

describe('webview/setup a post the page held back', function () {
    const { module: page, listeners } = loadEntrypoint(() => ({ api: (global as any).acquireVsCodeApi() }));

    describe('in the suite that caused it', function () {
        useEntrypoint(listeners);

        it('is still waiting when the last test ends', function () {
            window.setTimeout(() => page.api.postMessage({ command: 'late' }), 30);
            assert.deepStrictEqual(recordedPosts(), []);
        });
    });

    describe('in the next suite', function () {
        let postsBeforeFirstTest: unknown[];

        before(function () {
            postsBeforeFirstTest = recordedPosts();
        });

        it('does not see the delayed post in setup or in a test', async function () {
            assert.deepStrictEqual(postsBeforeFirstTest, []);
            await new Promise(resolve => setTimeout(resolve, 60));
            assert.deepStrictEqual(recordedPosts(), []);
        });
    });
});
