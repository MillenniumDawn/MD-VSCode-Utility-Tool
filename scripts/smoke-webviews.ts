// Evaluates every built webview bundle the way a preview panel does, and fails on a
// ReferenceError.
//
// Why this exists: the tests compile webviewsrc with `module: commonjs`, where an exported `const`
// read before its declaration is a property access that answers `undefined`. Webpack emits ESM,
// where the same read is a real binding in its temporal dead zone and throws -- so an entry can
// abort before it registers a single listener while every test stays green. That is exactly how the
// idea, event, character and decision previews came to draw their toolbar over an empty canvas.
//
// The check is deliberately narrow. A bundle is loaded with nothing but `acquireVsCodeApi` and an
// empty i18n table, so the ones that read their payload global at module scope (focustree,
// miopreview) throw a TypeError here and always will; seeding a payload for each of them would be a
// fixture to maintain rather than a check. A ReferenceError is different: it never means "the host
// did not hand me my data", it means a binding is missing or unreachable, and no payload would
// change that.
//
// Run it after `npm run webpack` (or `npm run package`), which is what writes static/.

import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { sharedWebviewChunk, webviewEntryFiles } from "./webview-entries.ts";

const staticDir = path.resolve(import.meta.dirname, "..", "static");

type EvaluationResult =
	| { kind: "reference-error"; message: string }
	| { kind: "other-error"; name: string };

function evaluate(name: string, directory = staticDir): EvaluationResult | undefined {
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

	const sharedScript = fs.readFileSync(path.join(directory, sharedWebviewChunk), "utf8");
	const entryScript = fs.readFileSync(path.join(directory, name), "utf8");
	try {
		window.eval(sharedScript);
		window.eval(entryScript);
		return undefined;
	} catch (error) {
		if (error instanceof window.ReferenceError) {
			return { kind: "reference-error", message: error.message };
		}
		return {
			kind: "other-error",
			name: typeof error === "object" && error !== null && "name" in error
				? String(error.name)
				: typeof error,
		};
	} finally {
		window.close();
	}
}

function main(directory = staticDir) {
	if (!fs.existsSync(directory)) {
		console.error(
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
		console.error(
			`Missing or invalid required webview file(s) in ${directory}: ${invalidFiles.join(", ")}. ` +
				"Run: npm run webpack",
		);
		return 1;
	}

	const failures = [];
	for (const name of bundles) {
		const thrown = evaluate(name, directory);
		if (thrown?.kind === "reference-error") {
			failures.push([name, thrown]);
			console.log(`FAIL ${name}: ${thrown.message}`);
		} else if (thrown) {
			// Not a failure: the module wanted its payload, which this harness does not provide.
			console.log(`ok   ${name} (${thrown.kind === "other-error" ? thrown.name : "unknown"} after load, ignored)`);
		} else {
			console.log(`ok   ${name}`);
		}
	}

	if (failures.length > 0) {
		console.error(
			`\n${failures.length} webview bundle(s) threw a ReferenceError while evaluating. ` +
				`A preview built from one of these draws its toolbar and nothing else.`,
		);
		return 1;
	}
	return 0;
}

const directoryArgument = process.argv.indexOf("--static-dir");
const selectedStaticDir = directoryArgument === -1 ? undefined : process.argv[directoryArgument + 1];
if (directoryArgument !== -1 && (!selectedStaticDir || selectedStaticDir.startsWith("--"))) {
	console.error("--static-dir requires a directory path");
	process.exitCode = 1;
} else {
	process.exitCode = main(selectedStaticDir ? path.resolve(selectedStaticDir) : staticDir);
}
