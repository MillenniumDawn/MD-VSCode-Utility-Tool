import * as assert from "assert";
import flatten from "lodash/flatten";
import { mock } from "node:test";
import { buildEventGraphPayload, eventsToGraph } from "../../../../previewdef/event/graph";
import { EventsLoader } from "../../../../previewdef/event/loader";
import { arrayToMap } from "../../../../util/common";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as fileloader from "../../../../util/fileloader";
import { LoaderSession } from "../../../../util/loader/loader";
import * as localisationIndex from "../../../../util/localisationIndex";
import { handOver } from "../../host";

// `#!localisation:` markers, from the event file to the texts on the cards.
describe("previewdef/event localisation markers", () => {
	const english = "localisation/english/tst_l_english.yml";
	const german = "localisation/german/tst_l_german.yml";
	const linked = "localisation/english/linked_l_english.yml";

	let settings: Record<string, unknown>;
	let files: Record<string, string>;
	let indexed: Record<string, string> | undefined;

	beforeEach(() => {
		settings = {};
		indexed = undefined;
		files = {
			"events/tst.txt": `
				add_namespace = tst
				country_event = { id = tst.1 title = tst.1.t option = { name = tst.1.a country_event = { id = linked.1 } } option = { name = tst.1.b } }
			`,
			[english]: 'l_english:\n tst.1.t:0 "§YMy§! title"\n tst.1.a:0 "Like $tst.name$"\n tst.name:0 "this"\n linked.1.t:1 "Elsewhere"\n',
		};
		handOver({
			workspace: { getConfiguration: () => settings as never },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) as never },
		});
		mock.method(fileloader, "readFileFromModOrHOI4", async (file: string) => {
			if (files[file] === undefined) {
				throw new Error(`the fixture has no ${file}`);
			}
			return [Buffer.from(files[file]), { path: file }];
		});
		mock.method(fileloader, "hoiFileExpiryToken", async (file: string) => files[file] ?? "");
		// A miss echoes the key.
		mock.method(localisationIndex, "getLocalisedTextQuick", async (key: string) => indexed?.[key] ?? key);
	});

	afterEach(() => {
		mock.restoreAll();
		settings = {};
		refreshFeatureFlags();
	});

	async function shown(loader = new EventsLoader("events/tst.txt")) {
		settings.localisationIndex = indexed !== undefined;
		refreshFeatureFlags();
		const { result, dependencies } = await loader.load(new LoaderSession(false));
		const events = arrayToMap(flatten(Object.values(result.events.eventItemsByNamespace)), "id");
		const { nodes, toolbarFlags } = await buildEventGraphPayload(eventsToGraph(events, result.mainNamespaces), result);
		const texts = nodes.map((node) => (node.kind === "option" ? node.name : node.title)).map((text) => text?.text);
		return { texts, toggle: toolbarFlags.hasLocalisation, dependencies };
	}

	function mark(...localisationFiles: string[]): void {
		files["events/tst.txt"] = localisationFiles.map((file) => `#!localisation:${file}\n`).join("") + files["events/tst.txt"];
	}

	it("shows the texts of a marked file with the index off, and offers the toggle for them", async () => {
		assert.deepStrictEqual(await shown().then(({ texts, toggle }) => ({ texts, toggle })), {
			texts: ["tst.1.t", "tst.1.a", undefined, "tst.1.b"],
			toggle: false,
		});

		mark(english);
		const { texts, toggle, dependencies } = await shown();
		assert.deepStrictEqual(texts, ["My title", "Like this", "Elsewhere", "tst.1.b"]);
		assert.strictEqual(toggle, true);
		assert.ok(dependencies.includes(english), "an edit to the marked file reaches the preview");
	});

	it("shows the raw key when the marked file has no entry called constructor", async () => {
		files["events/tst.txt"] = files["events/tst.txt"]!.replace("title = tst.1.t", "title = constructor");
		mark(english);
		assert.strictEqual((await shown()).texts[0], "constructor");
	});

	it("shows an edit to the marked file", async () => {
		mark(english);
		const loader = new EventsLoader("events/tst.txt");
		assert.strictEqual((await shown(loader)).texts[0], "My title");

		files[english] = 'l_english:\n tst.1.t:0 "Edited"\n';
		assert.strictEqual((await shown(loader)).texts[0], "Edited");
	});

	it("shows the preview language, and English where a text has none", async () => {
		files[german] = 'l_german:\n tst.1.t:0 "Mein Titel"\n';
		mark(german, english);
		assert.deepStrictEqual((await shown()).texts, ["My title", "Like this", "Elsewhere", "tst.1.b"]);

		settings.previewLocalisation = "German";
		assert.deepStrictEqual((await shown()).texts, ["Mein Titel", "Like this", "Elsewhere", "tst.1.b"]);
	});

	it("takes in the files a marked event file names, after its own", async () => {
		files["events/linked.txt"] = `#!localisation:${linked}\nadd_namespace = linked\ncountry_event = { id = linked.1 option = { name = linked.1.a } }`;
		files[linked] = 'l_english:\n tst.1.t:0 "Not this one"\n linked.1.a:0 "Go on"\n';
		mark(english);
		files["events/tst.txt"] = `#!event:events/linked.txt\n${files["events/tst.txt"]}`;

		assert.deepStrictEqual((await shown()).texts, ["My title", "Like this", "Elsewhere", "Go on", "tst.1.b"]);
	});

	it("fills in only what the index lacks", async () => {
		indexed = { "tst.1.t": "From the index" };
		mark(english);

		assert.deepStrictEqual((await shown()).texts, ["From the index", "Like this", "Elsewhere", "tst.1.b"]);
	});

	it("still shows the events when a marked file does not exist", async () => {
		mark("localisation/english/gone_l_english.yml", english);
		mock.method(console, "error", () => undefined);

		assert.strictEqual((await shown()).texts[0], "My title");
	});
});
