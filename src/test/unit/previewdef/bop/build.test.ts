import * as assert from "assert";
import { mock } from "node:test";
import { buildBopPreviewPayload } from "../../../../previewdef/bop/build";
import { getBopsFromFile } from "../../../../previewdef/bop/schema";
import { getDecisionsFromFile } from "../../../../previewdef/decision/schema";
import { convertNodeToJson } from "../../../../hoiformat/schema";
import { GuiFile, guiFileSchema } from "../../../../hoiformat/gui";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as localisationIndex from "../../../../util/localisationIndex";
import { StyleTable } from "../../../../util/styletable";
import { parse } from "../../hoi";
import { handOver } from "../../host";

function useSettings(settings: Record<string, unknown>): void {
	handOver({ workspace: { getConfiguration: () => settings as never } });
	refreshFeatureFlags();
}

describe("previewdef/bop/build", () => {
	beforeEach(() => {
		useSettings({ localisationIndex: true });
		mock.method(localisationIndex, "getLocalisedTextQuick", async (key: string, use = "text") => `${use}:${key}`);
	});

	afterEach(() => {
		mock.restoreAll();
		useSettings({});
	});

	it("shows a custom cost as a cost, in the row of its decision", async () => {
		const gui = convertNodeToJson<GuiFile>(parse(`
			guiTypes = {
				containerWindowType = {
					name = powerbalanceview
					size = { width = 100 height = 100 }
					gridboxType = { name = decision_grid slotsize = { width = 100 height = 40 } }
				}
			}
		`), guiFileSchema);
		const { cards } = await buildBopPreviewPayload({
			bops: getBopsFromFile(parse("balance = { decision_category = cat }"), "test.txt"),
			gfxFiles: [],
			window: { file: "test.gui", window: gui.guitypes[0].containerwindowtype[0] },
			templates: {},
			decisions: {
				cat: getDecisionsFromFile(parse(`
					cat = {
						custom = { cost = 5 custom_cost_text = cost_1_5 }
						plain = { cost = 5 }
					}
				`), "test.txt").categories[0].decisions,
			},
		}, new StyleTable());

		const costs = Array.from(cards[0].window!.html.matchAll(/bop-decision-cost">(.*?)</g), ([, cost]) => cost);
		assert.deepStrictEqual(costs, ["cost:cost_1_5", "5"]);
	});
});
