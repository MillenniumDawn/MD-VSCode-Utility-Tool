import * as fs from "node:fs";

export interface LaunchFailureDetails {
	name?: string;
	message: string;
	stack?: string;
}

interface StoredFailureResult {
	failed?: unknown;
	phase?: unknown;
	error?: { message?: unknown; stack?: unknown };
}

/**
 * The editor arguments for one startup-benchmark launch.
 *
 * Under xvfb-run on a Wayland desktop the editor otherwise picks the Wayland backend from the
 * session and opens windows on the user's display instead of the virtual X display.
 */
export function startupLaunchArgs(
	workspace: string,
	profile: string,
	directory: string,
	platform: NodeJS.Platform = process.platform,
): string[] {
	return [
		workspace,
		"--disable-extensions",
		"--new-window",
		`--user-data-dir=${profile}`,
		`--extensions-dir=${directory}/extensions`,
		...(platform === "linux" ? ["--ozone-platform=x11"] : []),
	];
}

export function describeError(error: unknown): LaunchFailureDetails {
	if (error instanceof Error) {
		return { name: error.name, message: error.message, stack: error.stack };
	}
	return { message: String(error) };
}

export function writeFailureResult(
	resultPath: string,
	phase: string | undefined,
	error: unknown,
	inputs?: unknown,
): void {
	fs.writeFileSync(
		resultPath,
		JSON.stringify({ failed: true, phase, inputs, error: describeError(error) }, null, 2),
	);
}

/** The reason the suite recorded for a failed launch, or undefined when it wrote none. */
export function failedLaunchReason(resultPath: string): string | undefined {
	try {
		const parsed = JSON.parse(fs.readFileSync(resultPath, "utf8")) as StoredFailureResult;
		if (parsed.failed !== true || typeof parsed.error?.message !== "string") {
			return undefined;
		}
		const stack = typeof parsed.error.stack === "string" ? `\n${parsed.error.stack}` : "";
		return `${parsed.error.message}${stack}`;
	} catch {
		return undefined;
	}
}
