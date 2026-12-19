import * as assert from "assert";
import { integrationLaunchArgs } from "../../../integration/launchArgs";

describe("desktop integration launch arguments", () => {
	it("uses X11 on Linux without changing other platforms", () => {
		assert.deepStrictEqual(integrationLaunchArgs("linux"), ["--disable-extensions", "--ozone-platform=x11"]);
		assert.deepStrictEqual(integrationLaunchArgs("win32"), ["--disable-extensions"]);
		assert.deepStrictEqual(integrationLaunchArgs("darwin"), ["--disable-extensions"]);
	});
});
