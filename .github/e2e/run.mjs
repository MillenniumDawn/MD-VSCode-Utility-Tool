// run.mjs <root> <desktop|server> <name=vsix>... [--only scene,scene] [--md folder]: runs every scene
// with each build and writes the results to <root>/out.
import fs from "node:fs";
import path from "node:path";
import { Editor, install } from "./editor.mjs";
import { scenes } from "./scenes.mjs";

const [root, kind, ...rest] = process.argv.slice(2);
const option = name => { const at = rest.indexOf(name); return at < 0 ? undefined : rest.splice(at, 2)[1]; };
const only = option("--only")?.split(",");
const mdOption = option("--md");
const md = mdOption && path.resolve(mdOption);
const helper = option("--helper");
const out = path.join(root, "out");
fs.mkdirSync(out, { recursive: true });
const results = [];

for (const build of rest) {
	const [name, vsix] = build.split("=");
	const extensions = path.join(root, "x", name);
	const { executable } = await install({ kind, vsix: path.resolve(vsix), helper: path.resolve(helper), into: extensions });
	for (const scene of scenes(root, md)) {
		if (only && !only.includes(scene.id)) {
			continue;
		}
		let vs;
		const started = Date.now();
		const record = (check, ok, got, ms) => {
			const line = { build: name, scene: scene.id, check, ok, ms, got: typeof got === "string" ? got : JSON.stringify(got) };
			results.push(line);
			console.log(`${ok ? "ok    " : "NOT OK"} ${name} | ${check} | ${ms} ms | ${line.got?.slice(0, 700)}`);
		};
		try {
			vs = await Editor.open({ kind, executable, extensions, name, folder: scene.folder, settings: scene.settings, size: scene.size, data: path.join(root, "d", name), shots: path.join(out, "shots") });
			console.log(`-- ${name} ${scene.id}: ${vs.version}, window ${await vs.size()}, open after ${Date.now() - started} ms`);
		} catch (error) {
			record(`${scene.id} opens`, false, String(error.stack ?? error).slice(0, 1500), Date.now() - started);
			await vs?.close();
			continue;
		}
		for (const [check, body] of scene.checks) {
			const from = Date.now();
			try {
				const { ok, got } = await body(vs, name);
				record(check, !!ok, got, Date.now() - from);
			} catch (error) {
				record(check, false, `ERROR ${String(error.stack ?? error).slice(0, 900)}`, Date.now() - from);
			}
			await vs.shot(`${kind}-${process.platform}-${name}-${check.replace(/[^\w#]+/g, "-")}`.replaceAll("#", ""));
		}
		const strange = vs.logs.filter(line => /PAGE ERROR/.test(line));
		if (strange.length) {
			console.log(`page errors: ${[...new Set(strange)].slice(0, 5).join("\n   ")}`);
		}
		await vs.close();
	}
}
fs.writeFileSync(path.join(out, `results-${kind}-${process.platform}.json`), JSON.stringify(results, undefined, 1));

const checks = [...new Set(results.map(result => result.check))];
const builds = [...new Set(results.map(result => result.build))];
const cell = result => !result ? "" : `${result.ok ? "ok" : "NOT OK"}`;
const table = [`| Check | ${builds.join(" | ")} |`, `| --- |${builds.map(() => " --- |").join("")}`, ...checks.map(check => `| ${check} | ${builds.map(build => cell(results.find(result => result.check === check && result.build === build))).join(" | ")} |`)].join("\n");
console.log(`\n${table}`);
if (process.env.GITHUB_STEP_SUMMARY) {
	fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${kind} on ${process.platform}\n\n${table}\n`);
}
const bad = results.filter(result => result.build !== "main" && !result.ok);
console.log(bad.length ? `${bad.length} checks are not ok with the pull requests` : "every check is ok with the pull requests");
process.exit(bad.length ? 1 : 0);
