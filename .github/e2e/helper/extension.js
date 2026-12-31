// Runs code from the test in the extension host, so that a test can edit a file as an open editor does.
const vscode = require("vscode");
const http = require("node:http");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

exports.activate = context => {
	const server = http.createServer((request, response) => {
		let body = "";
		request.on("data", part => body += part);
		request.on("end", async () => {
			try {
				const { code, args } = JSON.parse(body);
				const value = await new AsyncFunction("vscode", "args", "require", code)(vscode, args, require);
				response.end(JSON.stringify({ value: value ?? null }));
			} catch (error) {
				response.end(JSON.stringify({ error: String(error?.stack ?? error) }));
			}
		});
	});
	server.on("error", error => console.error("e2e helper", error));
	server.listen(Number(process.env.E2E_PORT), "127.0.0.1");
	context.subscriptions.push({ dispose: () => server.close() });
};
