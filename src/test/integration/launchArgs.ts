/** Keep Electron on the Xvfb display when integration tests run from a Wayland session. */
export function integrationLaunchArgs(platform: NodeJS.Platform): string[] {
	return platform === "linux" ? ["--disable-extensions", "--ozone-platform=x11"] : ["--disable-extensions"];
}
