# Validation guide

Use the Node version in `.nvmrc` (currently 24), then install the locked dependencies with
`npm ci`. CI runs most of the commands below (see [`test.yml`](../.github/workflows/test.yml)). Two
differ: CI runs `npm run test:coverage`, which wraps `npm test`, and no workflow runs
`npm run compile-ts`. The commands check different layers, and not all of them launch VS Code.

## Fast local checks

```sh
npm run lint
npm run check:scripts
npm run knip
npm run dupes
npm test
```

`npm test` first runs `scripts/compile-tests.ts`, which compiles both test TypeScript projects into
`out-test/` and `out-test-webview/`, then runs the unit suite and the other host and jsdom webview
tests with Mocha. It does not launch an editor or a browser. To run one already-compiled suite, use
the matching Mocha command:

```sh
./node_modules/.bin/mocha --forbid-only --require ./out-test/src/test/unit/setup.js \
  out-test/src/test/unit/util/cache.test.js
./node_modules/.bin/mocha --forbid-only --require ./out-test/src/test/_vscode_stub.js \
  out-test/src/test/fileloader.test.js
./node_modules/.bin/mocha --forbid-only --require ./out-test/src/test/_vscode_stub.js \
  out-test-webview/src/test/webview/hovertooltip.test.js
```

Replace the example file with the compiled test you are working on. Run `node scripts/compile-tests.ts`
first after changing test or source TypeScript; this is also the `pretest` step run automatically by
`npm test`. Unit tests use their own setup, while the broader host and webview suites load the VS
Code stub. Webview tests use jsdom, not Chromium.

## Types, coverage, and the shipped webview code

```sh
node scripts/native-tsc.ts --noEmit -p tsconfig.json
npm run compile-ts
npm run test:coverage
node scripts/diff-coverage.ts --base origin/main...HEAD --min 80
npm run package
npm run smoke:webviews
```

`npm run check:scripts` checks the release scripts and both build configs without emitting JavaScript.
Node 24 runs the TypeScript files directly, including in jobs that do not install dependencies.

`tsc --noEmit -p tsconfig.json` checks the production TypeScript project without writing files.
PR and release verification run this check once. Webpack only transpiles TypeScript, so neither
`npm run webpack` nor `npm run package` replaces this check.

`compile-ts` also checks the production project, but emits JavaScript and declaration files into
`out/`. CI uses the no-emit command instead.

`test:coverage` compiles and runs the normal unit and jsdom suites through c8. Thresholds are
configured in `package.json`. The changed-line command checks the generated `coverage/lcov.info`
against the named Git base and requires 80% coverage for executable changed lines. CI uses the pull
request merge commit's first parent (`HEAD^1`) as its base.

`package` builds the installable VSIX, including the production webpack bundles. `smoke:webviews`
evaluates the generated production webview bundles to catch load-time failures; it is a bundle
smoke check, not a browser interaction test. Build the bundles first with `npm run package` (or
`npm run webpack` while developing). `npm run package` also creates a `.vsix` in the repository
root.

## Editor and browser smoke tests

```sh
npm run test:integration
npm run test:web
```

The editor integration runner downloads and launches the pinned VS Code `1.138.0` desktop build
through `@vscode/test-electron`. All of its tests share one editor window, so add new ones to
`src/test/integration/suite/` instead of launching the editor again. The browser runner uses
Chromium through `@vscode/test-web`, with its commit pinned in
`src/test/integration/runWebTest.ts`; it runs against the browser smoke fixture. Both runners need
their corresponding VS Code or browser build available, so the first run may download several
hundred megabytes. On Linux, run the editor tests with `xvfb-run -a npm run test:integration`, as
CI does. That keeps the window off your desktop and works without a display server.

The editor and browser commands run a small integration smoke suite, not the full extension inside
every supported VS Code release or browser. [`test.yml`](../.github/workflows/test.yml) lists the CI
steps and their order.

## Desktop startup and first preview

```sh
npm run vscode:prepublish
npm run pretest
xvfb-run -a npm run test:integration -- --bench-startup \
  ../Millennium-Dawn/common/national_focus/05_france.txt /tmp/md-startup-1
```

Use a clean, trusted mod checkout and a new output directory outside it for each pair. The
runner stages a production-mode desktop build with timing probes there. It opens the Git root twice
in separate editor processes with the same isolated profile and installed extensions disabled.
It enables the GFX index. Pick a tree with shared focuses and DDS or TGA icons, like France's
in Millennium Dawn. The second launch must reuse both workspace indexes without reparsing.
Cold means an empty extension cache, not an empty OS file cache.

An optional last argument is a JSON object of editor settings, by full name. It is merged over the
runner's own settings for both launches and recorded as `settings` in the results. For example,
`'{"mdHoi4Utilities.imageDecodeWorkers": 1}'` compares one decode worker with the default of four.
`config` in the results shows the values the editor used. `preview.workers` holds the number of live
worker threads and, on Node 24 or later, each one's V8 heap statistics.

`cold.json` and `cached.json` record both revisions, settings, index timers and memory in bytes.
A launch that fails writes its error there instead, and the runner prints it. The matching `.log`
files hold editor output. The editor runs with `--ozone-platform=x11`, so on a Wayland desktop it
stays on the `xvfb-run` display. Activation measures loading the Utilities bundle
and registering it, not launching VS Code or searching for the workspace files. `idle.maxGapMs`
is the longest gap between 10 ms heartbeat samples from activation through a second with no
preview. `preview.maxGapMs` covers the preview request through posting the icon styles. Both
measure the whole extension host, as does RSS.

`preview.ready.ms` ends when the webview reports that it built the tree and wired up search.
`iconStylesMs` also starts at the preview request but ends when the host posts the icons, not
when the browser paints them. `workerRoundTripMs` sums overlapping image requests. It includes
worker startup and message delivery, so do not add it to the preview time.

## Compatibility checks against real mods

```sh
npm run compat -- --mod <mod-directory> [--game <HOI4-install>] \
  [--parent <parent-mod-directory>]... [--only decision,mio] [--verbose]
```

The compatibility runner drives each selected preview's loader and content builder on a real mod.
It can find file names and layouts that hand-written fixtures miss. It does not cover the world map.
`compat/mods.json` pins the mod revisions CI checks, and `compat/baseline/` records known results.
The workflow fails on a problem those baselines do not list, and on an entry that no longer occurs;
an existing baseline entry is not a claim that the preview works without problems. The fixture-only
compatibility test runs as part of `npm test` and needs no game installation. See
[`compat/README.md`](../compat/README.md) for mod pins, baseline updates, and vanilla manifest
maintenance.

## Continuous integration

Pull requests run [`test.yml`](../.github/workflows/test.yml). The pinned real-mod set is checked
by [`compat.yml`](../.github/workflows/compat.yml), and releases are verified and published by
[`release.yml`](../.github/workflows/release.yml). Passing `npm test` locally confirms the unit and
jsdom suites. It does not by itself confirm VSIX packaging, production bundle loading, the editor
or browser smoke suites, or real-mod compatibility.
