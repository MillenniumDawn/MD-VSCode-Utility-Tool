// Starts an editor with the extension in it and drives it. kind: "desktop" is the real VS Code,
// "server" is code-server on this machine, "web" is VS Code for the web in a browser.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import playwright from "playwright";

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const vscodeVersion = process.env.E2E_VSCODE || "1.138.0";
const webCommit = "2a59476c9bfcb90b3ddc372c36762471b7dfad1c";

const baseSettings = {
	"security.workspace.trust.enabled": false,
	"workbench.startupEditor": "none",
	"git.enabled": false,
	"telemetry.telemetryLevel": "off",
	"chat.disableAIFeatures": true,
	"update.mode": "none",
	"extensions.autoUpdate": false,
	"extensions.autoCheckUpdates": false,
	"extensions.ignoreRecommendations": true,
	"workbench.enableExperiments": false,
	"workbench.colorTheme": "Dark Modern",
	"workbench.secondarySideBar.defaultVisibility": "hidden",
	"window.commandCenter": false,
	"window.dialogStyle": "custom",
	"window.restoreWindows": "none",
	"explorer.autoReveal": false,
	"files.autoSave": "off",
	"files.watcherExclude": { "**/.git/**": true },
};

/** Asks again until the answer is truthy, and gives back the last one. */
export async function until(ask, ms = 15000, every = 150) {
	const end = Date.now() + ms;
	let last;
	for (;;) {
		let problem;
		last = await Promise.resolve().then(ask).catch(error => void (problem = error));
		if (last || Date.now() > end) {
			if (problem) {
				console.log(`   (${String(problem).slice(0, 300)})`);
			}
			return last;
		}
		await sleep(every);
	}
}

function send(port, code, args) {
	return new Promise((resolve, reject) => {
		const request = http.request({ host: "127.0.0.1", port, method: "POST", agent: false }, response => {
			let body = "";
			response.on("data", part => body += part);
			response.on("end", () => {
				const { value, error } = JSON.parse(body);
				return error ? reject(new Error(error)) : resolve(value);
			});
		});
		request.on("error", reject);
		request.end(JSON.stringify({ code, args }));
	});
}

/** The other end of the helper in VS Code for the web: hands out the code and takes the answers. */
class Desk {
	constructor(port) {
		this.jobs = [];
		this.open = new Map();
		this.server = http.createServer((request, response) => {
			response.setHeader("Access-Control-Allow-Origin", "*");
			response.setHeader("Access-Control-Allow-Private-Network", "true");
			if (request.url === "/next") {
				this.waiting = response;
				response.on("close", () => this.waiting === response && (this.waiting = undefined));
				return this.serve();
			}
			let body = "";
			request.on("data", part => body += part);
			request.on("end", () => {
				response.end("{}");
				if (body) {
					const { id, value, error } = JSON.parse(body);
					const job = this.open.get(id);
					this.open.delete(id);
					error ? job?.reject(new Error(error)) : job?.resolve(value);
				}
			});
		}).listen(port, "127.0.0.1");
	}

	serve() {
		if (this.waiting && this.jobs.length) {
			const response = this.waiting;
			this.waiting = undefined;
			response.end(JSON.stringify(this.jobs.shift()));
		}
	}

	run(code, args, ms = 60000) {
		return new Promise((resolve, reject) => {
			const id = `${Date.now()}-${Math.random()}`;
			this.open.set(id, { resolve, reject });
			this.jobs.push({ id, code, args });
			this.serve();
			setTimeout(() => {
				this.jobs = this.jobs.filter(job => job.id !== id);
				if (this.open.delete(id)) {
					reject(new Error("no answer from the helper"));
				}
			}, ms).unref();
		});
	}
}

const processEnv = { ...process.env };
delete processEnv.ELECTRON_RUN_AS_NODE;
let nextPort = 8450 + Math.floor(Math.random() * 400);

/** Puts the packaged extension and the helper into an extensions folder of their own. */
export async function install({ kind, vsix, helper, into }) {
	fs.rmSync(into, { recursive: true, force: true });
	fs.mkdirSync(into, { recursive: true });
	if (kind !== "desktop") {
		for (const file of [vsix, helper]) {
			const unpacked = path.join(into, "..", `unpack-${path.basename(file)}`);
			fs.rmSync(unpacked, { recursive: true, force: true });
			fs.mkdirSync(unpacked, { recursive: true });
			spawnSync("unzip", ["-q", file, "-d", unpacked]);
			const { publisher, name, version } = JSON.parse(fs.readFileSync(path.join(unpacked, "extension/package.json"), "utf8"));
			fs.renameSync(path.join(unpacked, "extension"), path.join(into, `${publisher}.${name}-${version}`.toLowerCase()));
			fs.rmSync(unpacked, { recursive: true, force: true });
		}
		return {};
	}
	const { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath } = await import("@vscode/test-electron");
	const executable = await downloadAndUnzipVSCode({ version: vscodeVersion });
	const cli = resolveCliPathFromVSCodeExecutablePath(executable);
	const windows = process.platform === "win32";
	for (const file of [vsix, helper]) {
		const quote = argument => windows ? `"${argument}"` : argument;
		const result = spawnSync(quote(cli), ["--install-extension", file, "--extensions-dir", into, "--user-data-dir", path.join(into, "..", "cli")].map(quote), { shell: windows, encoding: "utf8", env: processEnv });
		console.log(`${result.stdout ?? ""}${result.stderr ?? ""}`.trim());
		if (result.status !== 0) {
			throw new Error(`could not install ${file}: ${result.status} ${result.error ?? ""}`);
		}
	}
	return { executable };
}

export class Editor {
	/** folder: what the window opens. settings: user settings on top of the base ones. */
	static async open({ kind, executable, extensions, folder, settings = {}, data, size = { width: 1600, height: 1000 }, shots, name }) {
		fs.rmSync(data, { recursive: true, force: true });
		fs.mkdirSync(path.join(data, "User"), { recursive: true });
		const editor = new Editor();
		Object.assign(editor, { kind, data, shots, name, port: nextPort++, logs: [], settingsFile: path.join(data, "User", "settings.json") });
		editor.settings = { ...baseSettings, ...settings };
		editor.saveSettings();
		editor.mod = process.platform === "darwin" ? "Meta" : "Control";
		if (kind === "desktop") {
			const args = [folder, "--extensions-dir", extensions, "--user-data-dir", data, "--skip-welcome", "--skip-release-notes", "--disable-telemetry", "--disable-updates", "--no-sandbox", "--disable-crash-reporter", "--password-store=basic"];
			if (process.platform === "linux") {
				args.push("--ozone-platform=x11");
			}
			editor.app = await playwright._electron.launch({ executablePath: executable, args, env: { ...processEnv, E2E_PORT: String(editor.port) }, timeout: 90000 });
			editor.page = await editor.app.firstWindow({ timeout: 90000 });
		} else if (kind === "web") {
			const at = nextPort++;
			editor.desk = new Desk(editor.port);
			const helper = fs.readdirSync(extensions).find(name => name.startsWith("e2e."));
			const source = fs.readFileSync(path.join(import.meta.dirname, "helper", "browser.js"), "utf8");
			fs.writeFileSync(path.join(extensions, helper, "browser.js"), source.replace("E2E_PORT", String(editor.port)));
			const { open } = await import("@vscode/test-web");
			editor.server = await open({ browserType: "none", quality: "stable", commit: webCommit, folderPath: folder, extensionPaths: [extensions], port: at, testRunnerDataDir: path.join(data, "..", "web") });
			editor.browser = await playwright.chromium.launch({ executablePath: process.env.E2E_CHROMIUM, args: ["--use-gl=swiftshader"], ignoreDefaultArgs: ["--hide-scrollbars"] });
			const context = await editor.browser.newContext({ viewport: size, permissions: ["clipboard-read", "clipboard-write"] });
			editor.page = await context.newPage();
			await editor.page.goto(`http://localhost:${at}/`);
		} else {
			const at = nextPort++;
			const env = { ...processEnv, E2E_PORT: String(editor.port) };
			for (const proxy of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"]) {
				delete env[proxy];
			}
			editor.server = spawn(process.execPath, ["/tmp/cs/node_modules/code-server/out/node/entry.js", "--user-data-dir", data, "--extensions-dir", extensions, "--auth", "none", "--bind-addr", `127.0.0.1:${at}`, "--disable-telemetry", "--disable-update-check"], { env, stdio: "ignore" });
			process.on("exit", () => editor.server.kill());
			await until(() => new Promise(resolve => http.get({ host: "127.0.0.1", port: at, path: "/healthz", agent: false }, response => { response.resume(); resolve(true); }).on("error", () => resolve(false))), 30000);
			editor.browser = await playwright.chromium.launch({ executablePath: process.env.E2E_CHROMIUM, args: ["--use-gl=swiftshader"], ignoreDefaultArgs: ["--hide-scrollbars"] });
			const context = await editor.browser.newContext({ viewport: size, permissions: ["clipboard-read", "clipboard-write"] });
			editor.page = await context.newPage();
			await editor.page.goto(`http://127.0.0.1:${at}/?folder=${encodeURI(folder)}`);
		}
		const page = editor.page;
		page.setDefaultTimeout(8000);
		page.on("console", message => ["error", "warning"].includes(message.type()) && editor.logs.push(`${message.type()} ${message.text().slice(0, 300)}`));
		page.on("pageerror", error => editor.logs.push(`PAGE ERROR ${error.message} ${String(error.stack).split("\n").slice(0, 6).join(" ")}`));
		await page.waitForSelector(".monaco-workbench", { timeout: 60000 });
		if (editor.app) {
			await editor.resize(size.width, size.height);
		}
		const up = await until(() => editor.run("return vscode.version"), 60000, 300);
		if (!up) {
			throw new Error("the helper extension did not answer");
		}
		editor.version = up;
		if (kind === "web") {
			// The settings live in the browser there, and some of them count from the next start on.
			await editor.set({ ...baseSettings, ...settings });
			await editor.reload();
		}
		await editor.run("await vscode.extensions.all.find(e => /hearts-of-iron-iv-utilities/i.test(e.id))?.activate()");
		return editor;
	}

	saveSettings() {
		fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, undefined, "\t"));
	}

	async resize(width, height) {
		if (!this.app) {
			return this.page.setViewportSize({ width, height });
		}
		await this.app.evaluate(({ BrowserWindow }, [w, h]) => {
			const window = BrowserWindow.getAllWindows()[0];
			if (window.isMaximized()) {
				window.unmaximize();
			}
			window.setMinimumSize(300, 200);
			window.setContentSize(w, h);
		}, [width, height]);
		await sleep(500);
	}

	size() {
		return this.page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
	}

	/** Runs code in the extension host, with `vscode` and `args`. */
	run(code, args) {
		return this.desk ? this.desk.run(code, args) : send(this.port, code, args);
	}

	command(id, ...args) {
		return this.run("return await vscode.commands.executeCommand(args[0], ...args.slice(1)) === undefined ? null : 'done'", [id, ...args]);
	}

	/** Changes user settings as the Settings editor does. */
	async set(values) {
		await this.run("for (const [key, value] of Object.entries(args)) await vscode.workspace.getConfiguration().update(key, value === null ? undefined : value, vscode.ConfigurationTarget.Global)", values);
	}

	/** The color theme, whose name differs between VS Code versions. */
	async theme(name) {
		await this.run(`const { themes } = vscode.extensions.getExtension("vscode.theme-defaults").packageJSON.contributes;
			const theme = themes.find(theme => theme.id === args[0] || theme.id === "Default " + args[0]);
			await vscode.workspace.getConfiguration().update("workbench.colorTheme", theme.id, vscode.ConfigurationTarget.Global)`, [name]);
		await sleep(700);
	}

	/** A new file, made and filled in the editor. */
	create(file, content) {
		return this.run(`const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, args[0]);
			const change = new vscode.WorkspaceEdit();
			change.createFile(uri, { overwrite: true });
			await vscode.workspace.applyEdit(change);
			const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { viewColumn: 1, preview: false });
			await editor.edit(change => change.insert(new vscode.Position(0, 0), args[1]));
			await editor.document.save()`, [file, content]);
	}

	/** Reloads the window, as Developer: Reload Window does. */
	async reload() {
		if (this.app) {
			this.run("setTimeout(() => vscode.commands.executeCommand('workbench.action.reloadWindow'), 200)").catch(() => undefined);
			await sleep(3000);
		} else {
			await this.page.reload();
		}
		await this.page.waitForSelector(".monaco-workbench", { timeout: 60000 });
		await until(() => this.run("return vscode.version"), 60000, 300);
	}

	/** What the file dialogs of the commands are called. They are the system's own on the desktop. */
	async dialogTitles(commands) {
		const titles = [];
		for (const id of commands) {
			if (this.app) {
				await this.app.evaluate(({ dialog }) => {
					globalThis.e2eDialogs = [];
					dialog.showOpenDialog = async (...args) => {
						globalThis.e2eDialogs.push(args.at(-1).title || "no title");
						return { canceled: true, filePaths: [] };
					};
				});
			}
			this.command(id).catch(() => undefined);
			if (/modfile/.test(id)) {
				await this.page.waitForSelector(".quick-input-list .monaco-list-row", { timeout: 8000 });
				await this.page.keyboard.type("Browse", { delay: 20 });
				await sleep(500);
				await this.page.keyboard.press("Enter");
			}
			titles.push(await until(() => this.app
				? this.app.evaluate(() => globalThis.e2eDialogs[0])
				: this.page.evaluate(() => [...document.querySelectorAll(".quick-input-widget")].filter(element => element.offsetParent && /[\\/]/.test(element.querySelector("input[type=text], input:not([type])")?.value ?? "")).map(element => element.querySelector(".quick-input-title").textContent.trim() || "no title")[0]), 6000) ?? "none");
			await this.page.keyboard.press("Escape");
			await sleep(400);
		}
		return titles;
	}

	/** Opens a file of the folder in the first column. */
	async open(file, column = 1) {
		await this.run(`const folder = vscode.workspace.workspaceFolders[0].uri;
			const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, args[0]));
			await vscode.window.showTextDocument(document, { viewColumn: args[1], preview: false });`, [file, column]);
	}

	/** Replaces text in an open editor, as typing does. Not saved unless asked. */
	async edit(file, from, to, { save = false } = {}) {
		await this.open(file);
		return this.run(`const editor = vscode.window.activeTextEditor;
			const text = editor.document.getText();
			const at = text.indexOf(args[0]);
			if (at < 0) throw new Error('nothing to replace: ' + args[0]);
			await editor.edit(change => { for (let i = at; i >= 0; i = text.indexOf(args[0], i + args[0].length)) change.replace(new vscode.Range(editor.document.positionAt(i), editor.document.positionAt(i + args[0].length)), args[1]); });
			if (args[2]) await editor.document.save();
			return editor.document.getText().length`, [from, to, save]);
	}

	/** Closes every tab, and drops what is not saved, so that no question is left open. */
	async closeAll() {
		await this.run(`for (const document of vscode.workspace.textDocuments.filter(document => document.isDirty)) {
				await vscode.window.showTextDocument(document);
				await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
			}
			await vscode.commands.executeCommand("workbench.action.closeAllEditors")`);
		await until(async () => !(await this.frame()), 5000);
	}

	/** Opens a file and its preview, and waits until the page has something in it. */
	async preview(file, { ready = "body *", ms = 30000, only = false } = {}) {
		await this.closeAll();
		await this.open(file);
		const before = this.logs.length;
		await this.command("mdhoi4utilities.preview");
		this.f = await until(async () => {
			const frame = await this.frame();
			return frame && await frame.evaluate(selector => !!document.querySelector(selector), ready) ? frame : undefined;
		}, ms);
		if (!this.f) {
			this.f = await this.frame();
		}
		if (only) {
			await this.command("workbench.action.focusSecondEditorGroup");
			await this.command("workbench.action.maximizeEditorHideSidebar");
			await sleep(500);
		}
		this.pageLogs = () => this.logs.slice(before).filter(line => !/sandbox|focus-without|Autofocus/.test(line));
		return this.f;
	}

	/** The page of the preview that can be seen. */
	async frame() {
		for (const frame of this.page.frames().filter(candidate => /fake\.html/.test(candidate.url())).reverse()) {
			try {
				const outer = await (await (await frame.frameElement()).ownerFrame()).frameElement();
				if (await outer.isVisible()) {
					return frame;
				}
			} catch { /* gone meanwhile */ }
		}
		return undefined;
	}

	/** Asks the page of the preview until it says something. */
	see(question, argument, ms = 8000) {
		return until(async () => {
			this.f = await this.frame();
			return this.f?.evaluate(question, argument);
		}, ms);
	}

	toasts() {
		return this.page.$$eval(".notification-list-item-message", items => items.map(item => item.textContent.replaceAll("\u00a0", " ")));
	}

	async clearToasts() {
		await this.command("notifications.clearAll");
	}

	statusBar() {
		return this.page.$$eval(".statusbar-item", items => items.map(item => `${item.textContent.trim()} | ${item.getAttribute("aria-label") ?? ""}`).filter(text => text.length > 3));
	}

	async shot(name) {
		if (!this.shots) {
			return;
		}
		fs.mkdirSync(this.shots, { recursive: true });
		await this.page.screenshot({ path: path.join(this.shots, `${name}.jpg`), type: "jpeg", quality: 70, timeout: 20000 }).catch(error => console.log(`no picture ${name}: ${String(error).slice(0, 200)}`));
	}

	/** The extension's own log. */
	log() {
		const found = [];
		const walk = folder => {
			for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
				const full = path.join(folder, entry.name);
				if (entry.isDirectory()) {
					walk(full);
				} else if (/HOI4|Hearts|Modding/i.test(entry.name) && entry.name.endsWith(".log")) {
					found.push(full);
				}
			}
		};
		if (fs.existsSync(path.join(this.data, "logs"))) {
			walk(path.join(this.data, "logs"));
		}
		return found.map(file => fs.readFileSync(file, "utf8")).join("\n");
	}

	async close() {
		if (this.app) {
			const child = this.app.process();
			await Promise.race([this.app.close().catch(() => undefined), sleep(15000)]);
			if (child.exitCode === null) {
				child.kill("SIGKILL");
			}
		} else {
			await this.browser?.close();
			if (this.desk) {
				await Promise.resolve(this.server?.dispose()).catch(() => undefined);
				this.desk.server.closeAllConnections();
				this.desk.server.close();
			} else {
				this.server?.kill();
			}
		}
	}
}
