import * as assert from "assert";
import { mock } from "node:test";
import { localise, localiseLabel } from "../../../previewdef/localise";
import { refreshFeatureFlags } from "../../../util/featureflags";
import * as localisationIndex from "../../../util/localisationIndex";
import { handOver } from "../host";

function useSettings(settings: Record<string, unknown>): void {
	handOver({ workspace: { getConfiguration: () => settings as never } });
	refreshFeatureFlags();
}

describe("previewdef/localise", () => {
	beforeEach(() => {
		useSettings({ localisationIndex: true });
		// What the index answers for a value that is only icons.
		mock.method(localisationIndex, "getLocalisedTextQuick", async () => "");
	});

	afterEach(() => {
		mock.restoreAll();
		// The flags are cached, so put them back for the files that run after this one.
		useSettings({});
	});

	it("shows the key rather than a blank", async () => {
		assert.deepStrictEqual(await localise("KEY"), { key: "KEY", text: "KEY" });
		assert.strictEqual(await localiseLabel("KEY", "text-first"), "KEY");
	});
});
