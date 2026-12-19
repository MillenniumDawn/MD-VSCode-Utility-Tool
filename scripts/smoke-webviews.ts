// Evaluates every built webview bundle the way a preview panel does, and fails on any value it
// throws while evaluating, whether the shared chunk or the entry itself throws it.
//
// Why this exists: the tests compile webviewsrc with `module: commonjs`, where an exported `const`
// read before its declaration is a property access that answers `undefined`. Webpack emits ESM,
// where the same read is a real binding in its temporal dead zone and throws -- so an entry can
// abort before it registers a single listener while every test stays green. That is exactly how the
// idea, event, character and decision previews came to draw their toolbar over an empty canvas.
//
// A bundle is loaded with only what every panel gets before its payload arrives: `acquireVsCodeApi`,
// an empty i18n table, and empty `focusTrees` and `mios` arrays -- the two payload globals that
// focustree and miopreview read at module scope to size their initial selection. Seeding those
// keeps the expected "the host has not sent the payload yet" TypeErrors out of the run, so every
// remaining throw is unexpected: a missing binding, a dead-zone read, a shape nothing models. Each
// one fails the check, with the bundle and the thrown value printed; nothing is ignored.
//
// Run it after `npm run webpack` (or `npm run package`), which is what writes static/.

import fs from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { JSDOM } from "jsdom";
import { sharedWebviewChunk, webviewEntryFiles } from "./webview-entries.ts";

const staticDir = path.resolve(import.meta.dirname, "..", "static");

function evaluate(name: string, directory = staticDir): string | undefined {
	const dom = new JSDOM("<!DOCTYPE html><body></body>", {
		url: "https://localhost",
		pretendToBeVisual: true,
		runScripts: "outside-only",
	});
	const window = dom.window;
	window.acquireVsCodeApi = () => ({
		postMessage: () => undefined,
		getState: () => ({}),
		setState: () => undefined,
	});
	window.__i18ntable = {};
	// focustree reads focusTrees.length and miopreview reads mios.length while the module is still
	// evaluating, before the host's payload message can possibly arrive; empty arrays let those
	// reads finish, so a throw later in the evaluation is a real defect rather than the known
	// absence of a payload.
	window.focusTrees = [];
	window.mios = [];

	const sharedScript = fs.readFileSync(path.join(directory, sharedWebviewChunk), "utf8");
	const entryScript = fs.readFileSync(path.join(directory, name), "utf8");
	let phase: "shared chunk" | "entry" = "shared chunk";
	try {
		window.eval(sharedScript);
		phase = "entry";
		window.eval(entryScript);
		return undefined;
	} catch (error) {
		// Realm Errors carry the reader's message ("x is not defined"); anything else a bundle can
		// throw -- a plain object, a string, null -- is printed as it stands, so the report shows
		// what actually came out of the evaluation instead of a guessed name.
		const message = error instanceof window.Error ? error.message : inspect(error);
		return phase === "entry" ? message : `shared chunk ${sharedWebviewChunk} threw: ${message}`;
	} finally {
		window.close();
	}
}

export function smokeWebviews(directory = staticDir, output: Pick<Console, "log" | "error"> = console) {
	if (!fs.existsSync(directory)) {
		output.error(
			`No ${directory}. Build the webview bundles first: npm run webpack`,
		);
		return 1;
	}

	const bundles = [...webviewEntryFiles].sort();
	const requiredFiles = [sharedWebviewChunk, ...bundles];
	const invalidFiles = requiredFiles.filter((name) => {
		try {
			return !fs.statSync(path.join(directory, name)).isFile();
		} catch {
			return true;
		}
	});
	if (invalidFiles.length > 0) {
		output.error(
			`Missing or invalid required webview file(s) in ${directory}: ${invalidFiles.join(", ")}. ` +
				"Run: npm run webpack",
		);
		return 1;
	}

	const failures: string[] = [];
	for (const name of bundles) {
		const failure = evaluate(name, directory);
		if (failure !== undefined) {
			failures.push(name);
			output.log(`FAIL ${name}: ${failure}`);
		} else {
			output.log(`ok   ${name}`);
		}
	}

	if (failures.length > 0) {
		output.error(
			`\n${failures.length} webview bundle(s) threw while evaluating. ` +
				"An entry that throws while loading aborts before it registers a listener, " +
				"so a preview built from one of these draws its toolbar and nothing else.",
		);
		return 1;
	}
	return 0;
}

if (process.argv[1] === import.meta.filename) {
	const directoryArgument = process.argv.indexOf("--static-dir");
	const selectedStaticDir = directoryArgument === -1 ? undefined : process.argv[directoryArgument + 1];
	if (directoryArgument !== -1 && (!selectedStaticDir || selectedStaticDir.startsWith("--"))) {
		console.error("--static-dir requires a directory path");
		process.exitCode = 1;
	} else {
		process.exitCode = smokeWebviews(selectedStaticDir ? path.resolve(selectedStaticDir) : staticDir);
	}
}
