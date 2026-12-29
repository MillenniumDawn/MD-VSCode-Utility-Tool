import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { parseHoi4File } from "../../../../hoiformat/hoiparser";
import { renderMioFile } from "../../../../previewdef/mio/contentbuilder";
import { MioLoader } from "../../../../previewdef/mio/loader";
import { getMiosFromFile } from "../../../../previewdef/mio/schema";
import { hashUpdate, normalizeRender } from "../../../../previewdef/updateablepreview";
import { refreshFeatureFlags } from "../../../../util/featureflags";
import * as exclusivelinkimages from "../../../../util/hoi4gui/exclusivelinkimages";
import * as imagecache from "../../../../util/image/imagecache";
import * as localisationIndex from "../../../../util/localisationIndex";
import { handOver } from "../../host";

const file = "common/military_industrial_organization/organizations/test.txt";
const webview = { asWebviewUri: (u: unknown) => u, cspSource: "" } as unknown as vscode.Webview;
const uri = { toString: () => `file:///${file}` } as vscode.Uri;

const source = `
	test_org = {
		name = test_org
		trait = { token = trait_a icon = GFX_slow position = { x = 0 y = 0 } }
		trait = { token = trait_b icon = GFX_fast position = { x = 1 y = 0 } }
	}
`;

describe("previewdef/mio/contentbuilder", () => {
	const loader = {
		file,
		load: async () => ({ result: { mios: getMiosFromFile(parseHoi4File(source, file), file), gfxFiles: [] }, dependencies: [] }),
	} as unknown as MioLoader;

	let slowIcon: string;

	beforeEach(() => {
		handOver({ workspace: { getConfiguration: () => ({}) } });
		mock.method(exclusivelinkimages, "loadExclusiveLinkImages", async () => undefined);
		mock.method(imagecache, "getImageByPath", async () => undefined);
		mock.method(imagecache, "getSpriteByGfxName", async (name: string) => {
			await new Promise(resolve => setTimeout(resolve, name === slowIcon ? 20 : 0));
			return undefined;
		});
	});

	afterEach(() => {
		mock.restoreAll();
	});

	async function render(): Promise<{ order: string[]; hash: number }> {
		const { update } = normalizeRender(await renderMioFile(loader, uri, webview));
		assert.ok(update);
		const renderedTrait = update.data?.renderedTrait as Record<string, Record<string, string>>;
		return { order: Object.keys(renderedTrait["test_org"]), hash: hashUpdate(update) };
	}

	it("keeps traits in the organization's order whichever finishes rendering first", async () => {
		slowIcon = "GFX_slow";
		const firstLast = await render();
		slowIcon = "GFX_fast";
		const firstFirst = await render();

		assert.deepStrictEqual(firstLast.order, ["trait_a", "trait_b"]);
		assert.deepStrictEqual(firstFirst.order, ["trait_a", "trait_b"]);
		assert.strictEqual(firstLast.hash, firstFirst.hash);
	});

	it("reveals the trait ID on hover without shifting the name", async () => {
		const { update } = normalizeRender(await renderMioFile(loader, uri, webview));
		assert.ok(update?.styleCss);
		const card = (update.data?.renderedTrait as Record<string, Record<string, string>>)["test_org"]!["trait_a"]!;
		assert.match(card, /grid-name st-trait-label st-trait-label-id">\s*<span class="grid-name-id">trait_a<\/span>/);
		assert.match(card, /grid-name st-trait-label st-trait-label-name">\s*<span class="grid-name-text">/);
		assert.match(update.styleCss, /\.st-trait-label \{[^}]*position: absolute;/);
		assert.match(update.styleCss, /\.st-trait-label-id \{[^}]*display: none;/);
		assert.match(update.styleCss, /\.st-trait-common:hover \.st-trait-label-id \{ display: block; \}/);
		assert.doesNotMatch(update.styleCss, /\.st-trait-common:hover \.st-trait-label-name\b/);
	});

	it("keeps the spaces of a name so it wraps between words, and puts all of it in the tooltip", async () => {
		const name = "Dedicated <Production> Line";
		const escaped = "Dedicated &lt;Production&gt; Line";
		handOver({ workspace: { getConfiguration: () => ({ localisationIndex: true }) } });
		refreshFeatureFlags();
		mock.method(localisationIndex, "getLocalisedTextQuick", async () => name);
		try {
			const { update } = normalizeRender(await renderMioFile(loader, uri, webview));
			const card = (update!.data!.renderedTrait as Record<string, Record<string, string>>)["test_org"]!["trait_a"]!;

			assert.ok(card.includes(`<span class="grid-name-text">${escaped}</span>`), card);
			assert.ok(card.includes(`title="trait_a\n${escaped}\n`), card);
		} finally {
			handOver({ workspace: { getConfiguration: () => ({}) } });
			refreshFeatureFlags();
		}
	});
});
