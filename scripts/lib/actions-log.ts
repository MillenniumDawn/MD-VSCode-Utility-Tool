// Stdout is reserved for results (including JSON or GITHUB_OUTPUT); Actions reads workflow commands from stderr too.
function escapeData(value: unknown) {
	return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(value: unknown) {
	return escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function warn(message: string, { file, line }: { file?: string; line?: number } = {}) {
	const location = file === undefined ? '' : ` file=${escapeProperty(file)},line=${escapeProperty(line)}`;
	process.stderr.write(`::warning${location}::${escapeData(message)}\n`);
}

export function notice(message: string) {
	process.stderr.write(`::notice::${escapeData(message)}\n`);
}
