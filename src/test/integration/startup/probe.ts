// Entry point of the temporary desktop build. The editor still activates it through workspaceContains.
import { Worker as NodeWorker } from "worker_threads";
import * as vscode from "vscode";

const indexes: string[] = [];
const images = { jobs: 0, failed: 0, workerRoundTripMs: 0 };
let ready: { ms: number; rss: number; imageJobs: number } | undefined;
let iconStylesMs: number | undefined;
let previewStart: number | undefined;
let finish: () => void;
const iconsPosted = new Promise<void>(resolve => { finish = resolve; });

// The pool has at most one outstanding job per worker. Times overlap across workers.
export class Worker extends NodeWorker {
	private sent = 0;
	constructor(...args: ConstructorParameters<typeof NodeWorker>) {
		super(...args);
		this.on("message", (response: { error?: unknown }) => {
			images.jobs++;
			images.workerRoundTripMs += performance.now() - this.sent;
			if (response.error) { images.failed++; }
		});
	}
	override postMessage(...args: Parameters<NodeWorker["postMessage"]>): void {
		this.sent = performance.now();
		super.postMessage(...args);
	}
}

function createWebviewPanel(...args: Parameters<typeof vscode.window.createWebviewPanel>) {
	const panel = vscode.window.createWebviewPanel(...args);
	const webview = panel.webview;
	webview.onDidReceiveMessage(message => {
		if (message?.command === "ready" && previewStart !== undefined) {
			ready ??= { ms: performance.now() - previewStart, rss: process.memoryUsage.rss(), imageJobs: images.jobs };
		}
	});
	const post = webview.postMessage.bind(webview);
	webview.postMessage = message => {
		const sent = post(message);
		if (message?.type === "iconStyles" && previewStart !== undefined) {
			iconStylesMs ??= performance.now() - previewStart;
			finish();
		}
		return sent;
	};
	return panel;
}

function createOutputChannel(name: string) {
	const channel = vscode.window.createOutputChannel(name);
	const append = channel.appendLine.bind(channel);
	channel.appendLine = line => {
		if (line.includes("[Timer]")) { indexes.push(line.slice(line.indexOf("[Timer]"))); }
		append(line);
	};
	return channel;
}

export const api = Object.create(vscode, {
	window: { value: Object.create(vscode.window, {
		createWebviewPanel: { value: createWebviewPanel },
		createOutputChannel: { value: createOutputChannel },
	}) },
});

function memory() {
	const { rss, heapUsed, external } = process.memoryUsage();
	return { rss, heapUsed, external };
}

export function activate(context: vscode.ExtensionContext) {
	const before = memory();
	let last = performance.now();
	let maxGapMs = 0;
	function tick() {
		const now = performance.now();
		maxGapMs = Math.max(maxGapMs, now - last);
		last = now;
	}
	const heartbeat = setInterval(tick, 10);
	const start = performance.now();
	let loaded = start;
	let activated = start;
	let activation: { loadMs: number; registerMs: number; before: ReturnType<typeof memory>; after: ReturnType<typeof memory> } | undefined;
	let activationError: unknown;
	try {
		const utilities = require("./utilities") as typeof import("../../../extension");
		loaded = performance.now();
		utilities.activate(context);
		activated = performance.now();
		activation = { loadMs: loaded - start, registerMs: activated - loaded, before, after: memory() };
	} catch (error) {
		activationError = error;
		clearInterval(heartbeat);
		console.error("Startup probe activation failed:", error);
	}
	return async (uri: vscode.Uri) => {
		try {
			if (activationError !== undefined) {
				throw activationError;
			}
			if (activation === undefined) {
				throw new Error("Startup probe activation produced no measurements");
			}
			await new Promise(resolve => setTimeout(resolve, 1000));
			tick();
			const idle = { maxGapMs, ...memory() };
			if (indexes.length || images.jobs || vscode.window.tabGroups.all.some(group => group.tabs.length)) {
				throw new Error("Expected startup without a restored preview or index work");
			}
			maxGapMs = 0;
			previewStart = last = performance.now();
			await vscode.commands.executeCommand("mdhoi4utilities.preview", uri);
			await iconsPosted;
			tick();
			if (!ready || iconStylesMs === undefined || images.jobs === 0 || images.failed) {
				throw new Error(`Expected a ready focus tree, icon styles and successful worker decodes: ${JSON.stringify(images)}`);
			}
			return { activation, idle, preview: { ready, iconStylesMs, maxGapMs, ...memory() }, indexes, images };
		} finally {
			clearInterval(heartbeat);
		}
	};
}
