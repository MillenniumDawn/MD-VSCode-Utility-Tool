// The same for VS Code for the web, where an extension cannot listen on a port: it asks for work.
const vscode = require("vscode");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const base = "http://127.0.0.1:E2E_PORT";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let active = true;

exports.activate = context => {
	context.subscriptions.push({ dispose: () => active = false });
	void (async () => {
		while (active) {
			const job = await fetch(`${base}/next`).then(answer => answer.json()).catch(() => undefined);
			if (!job?.code) {
				await sleep(job ? 0 : 300);
				continue;
			}
			let answer;
			try {
				answer = { id: job.id, value: await new AsyncFunction("vscode", "args", "require", job.code)(vscode, job.args, () => undefined) ?? null };
			} catch (error) {
				answer = { id: job.id, error: String(error?.stack ?? error) };
			}
			await fetch(`${base}/answer`, { method: "POST", body: JSON.stringify(answer) }).catch(() => undefined);
		}
	})();
};
