import * as assert from "assert";
import { __resetLocalisationIndexForTests, getLocalisedTextQuick } from "../../../util/localisationIndex";
import { listed, useIndexWorld } from "../indexes";

describe("util/localisationIndex with Korean as the preview language", () => {
	const world = useIndexWorld(__resetLocalisationIndexForTests, { localisationIndex: true, previewLocalisation: "Korean" });

	function files(contents: Record<string, string>): void {
		world.useDisk();
		world.list = (_root, half) => half === "workspace" ? Object.keys(contents).flatMap((name) => listed([name])) : [];
		world.read = (relativePath) => Buffer.from(contents[relativePath.slice(relativePath.lastIndexOf("/") + 1)]!);
	}

	it("shows the Korean text, or the English one where there is none", async () => {
		files({
			"a_l_english.yml": 'l_english:\n BOTH:0 "United States"\n ENGLISH:0 "Only in English"',
			"a_l_korean.yml": '\ufeffl_korean:\n BOTH:0 "미국"',
		});

		assert.strictEqual(await getLocalisedTextQuick("BOTH"), "미국");
		assert.strictEqual(await getLocalisedTextQuick("ENGLISH"), "Only in English");
	});

	it("finds the Korean part of a file that was indexed before Korean was a language", async () => {
		files({ "all_l_english.yml": 'l_english:\n KEY:0 "United States"\nl_korean:\n KEY:0 "미국"' });
		const path = "localisation/all_l_english.yml";
		world.disk.set(world.cacheFile("localisationIndex.workspace.manifest.json"), Buffer.from(JSON.stringify({
			version: 5, successfulReadsOnly: true, entries: [{ filePath: path, mtime: 1, size: 1 }],
		})));
		world.disk.set(world.cacheFile("localisationIndex.workspace.data.jsonl"), Buffer.from(`${JSON.stringify(["l_english", path, { KEY: "United States" }])}\n1\n`));

		assert.strictEqual(await getLocalisedTextQuick("KEY"), "미국");
	});
});
