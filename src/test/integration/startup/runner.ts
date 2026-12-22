import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import webpack from "webpack";
import { launchFailure, parseSettings, verifyPair } from "./verify";

// Only the benchmark build observes the editor calls and worker messages.
async function buildProbe(root: string, extension: string): Promise<void> {
	const configs = require("../../../../../webpack.config.mts").default;
	const [desktop]: webpack.Configuration[] = configs({}, { mode: "production" });
	const dist = path.join(extension, "dist");
	fs.mkdirSync(dist, { recursive: true });
	for (const file of ["package.json", "package.nls.json", "package.nls.en.json", "dist/imageWorker.js"]) {
		fs.copyFileSync(path.join(root, file), path.join(extension, file));
	}
	fs.cpSync(path.join(root, "static"), path.join(extension, "static"), { recursive: true });
	fs.copyFileSync(path.join(__dirname, "probe.js"), path.join(dist, "extension.js"));
	await new Promise<void>((resolve, reject) => {
		webpack({
			...desktop,
			mode: "production",
			output: { ...desktop.output, path: dist, filename: "utilities.js" },
			externals: {
				...desktop.externals as Record<string, string>,
				vscode: ["commonjs ./extension", "api"],
				worker_threads: "commonjs ./extension",
			},
		}, (error, stats) => {
			if (error || !stats || stats.hasErrors()) {
				reject(error ?? new Error(stats?.toString("errors-only")));
			} else {
				resolve();
			}
		});
	});
}

export async function benchmarkStartup(version: string, root: string, focusFile: string, output: string, settingsJson?: string): Promise<void> {
	if (!focusFile || !output) {
		throw new Error("Usage: npm run test:integration -- --bench-startup <focus file> <new output directory> [settings JSON]");
	}
	const settings = parseSettings(settingsJson);
	const file = fs.realpathSync(focusFile);
	const workspace = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: path.dirname(file), encoding: "utf8" }).trim();
	const fixture = path.relative(workspace, file).replace(/\\/g, "/");
	const directory = path.resolve(output);
	const extension = path.join(directory, "extension");
	const revision = (cwd: string) => execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
	const inputs = { fixture, mod: revision(workspace), extension: revision(root), platform: `${os.platform()} ${os.release()} ${os.arch()}`, settings };
	function checkWorkspace() {
		if (revision(workspace) !== inputs.mod || execFileSync("git", ["status", "--porcelain"], { cwd: workspace }).length) {
			throw new Error("The benchmark needs one clean mod checkout throughout both launches");
		}
	}
	checkWorkspace();
	fs.mkdirSync(directory);
	await buildProbe(root, extension);
	const profile = path.join(directory, "profile");
	fs.mkdirSync(path.join(profile, "User"), { recursive: true });
	fs.writeFileSync(path.join(profile, "User", "settings.json"), JSON.stringify({
		"mdHoi4Utilities.gfxIndex": true,
		"window.restoreWindows": "none",
		"git.enabled": false,
		...settings,
	}));
	async function launch(phase: string) {
		const result = path.join(directory, `${phase}.json`);
		const logPath = path.join(directory, `${phase}.log`);
		const log = fs.createWriteStream(logPath);
		console.log(`${phase} editor log: ${logPath}`);
		try {
			await runTests({
				version, stdout: log, stderr: log,
				extensionDevelopmentPath: extension,
				extensionTestsPath: path.join(__dirname, "suite"),
				// Under xvfb-run on a Wayland desktop, Electron would otherwise open on the real session.
				launchArgs: [workspace, "--ozone-platform=x11", "--disable-extensions", "--new-window", `--user-data-dir=${profile}`, `--extensions-dir=${directory}/extensions`],
				extensionTestsEnv: {
					MD_BENCH_INPUTS: JSON.stringify(inputs), MD_BENCH_RESULT: result, MD_BENCH_PHASE: phase,
				},
			});
		} catch (error) {
			const written = fs.existsSync(result) ? fs.readFileSync(result, "utf8") : undefined;
			throw new Error(launchFailure(phase, written, [logPath, path.join(profile, "logs")]), { cause: error });
		} finally {
			log.end();
		}
		checkWorkspace();
		return JSON.parse(fs.readFileSync(result, "utf8"));
	}
	const cold = await launch("cold");
	const cached = await launch("cached");
	verifyPair(cold, cached);
	console.log(JSON.stringify([cold, cached], null, 2));
}
