import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import { parseHoi4File } from "../../../hoiformat/hoiparser";
import { BopLoader } from "../../../previewdef/bop/loader";
import { CharactersLoader } from "../../../previewdef/character/loader";
import { DecisionsLoader } from "../../../previewdef/decision/loader";
import { EventsLoader } from "../../../previewdef/event/loader";
import { FocusTreeLoader } from "../../../previewdef/focustree/loader";
import { getFocusOverlayImage, getFocusTitlebarImage } from "../../../previewdef/focustree/titlebar";
import { GuiFileLoader } from "../../../previewdef/gui/loader";
import { IdeasLoader } from "../../../previewdef/idea/loader";
import { MioLoader } from "../../../previewdef/mio/loader";
import { TechnologyTreeLoader } from "../../../previewdef/technology/loader";
import { UserError } from "../../../util/common";
import { refreshFeatureFlags } from "../../../util/featureflags";
import * as fileloader from "../../../util/fileloader";
import { _clearImageCachesForTest, getSpriteByGfxName } from "../../../util/image/imagecache";
import { LoaderSession, LoadResult } from "../../../util/loader/loader";
import { handOver } from "../host";
import { makeZeroPng, pngHeader } from "../png";

type Load = (file: string, content: string) => Promise<LoadResult<{ gfxFiles: string[] }>>;
type AnyLoader = new (file: string, contentProvider: () => Promise<string>) => { load(session: LoaderSession): ReturnType<Load> };

const modGfx = "interface/sub/mod.gfx";
const modWidth = 2;

function picture(width: number): Buffer {
	return makeZeroPng([pngHeader(width, 1, 0)], width * 4 + 1);
}

function sprite(name: string, texture: string): string {
	return `spriteTypes = { spriteType = { name = "${name}" texturefile = "${texture}" } }`;
}

// [preview, loader, file, its content, the sprite it draws, the .gfx file that preview always reads]
const previews: [string, AnyLoader, string, string, string, string?][] = [
	["idea", IdeasLoader, "common/ideas/t.txt", "ideas = { country = { t = { picture = t } } }", "GFX_idea_t", "interface/ideas.gfx"],
	["decision", DecisionsLoader, "common/decisions/t.txt", "c = { t = { icon = t } }", "GFX_decision_t", "interface/decisions.gfx"],
	["character", CharactersLoader, "common/characters/t.txt", "characters = { t = { portraits = { civilian = { large = GFX_t } } } }", "GFX_t"],
	["event", EventsLoader, "events/t.txt", "country_event = { id = t.1 picture = GFX_t }", "GFX_t", "interface/eventpictures.gfx"],
	["balance of power", BopLoader, "common/bop/t.txt", "t = { initial_value = 0 side = { id = a icon = GFX_t } }", "GFX_t", "interface/powerbalanceview.gfx"],
	["MIO", MioLoader, "common/military_industrial_organization/organizations/t.txt", "t = { trait = { token = a icon = GFX_t } }", "GFX_t", "interface/ideas.gfx"],
	["technology", TechnologyTreeLoader, "common/technologies/t.txt", "technologies = { t = { } }", "GFX_t_medium", "interface/technologies.gfx"],
	["GUI", GuiFileLoader, "interface/t.gui", "guiTypes = { containerWindowType = { name = w iconType = { name = i spriteType = GFX_t } } }", "GFX_t", "interface/t.gfx"],
	["focus tree", FocusTreeLoader, "common/national_focus/t.txt", "focus_tree = { id = t focus = { id = f icon = GFX_t x = 0 y = 0 } }", "GFX_t", "interface/goals.gfx"],
];

describe("previews with the gfx index off", () => {
	// The mod's files are listed before the game's.
	let files: Record<string, string | Buffer>;

	beforeEach(() => {
		files = { "gfx/mod.png": picture(modWidth), "gfx/game.png": picture(1) };
		const uriOf = (path: string) => (path in files ? { path } as vscode.Uri : undefined);
		const read = async (path: string): Promise<[Buffer, vscode.Uri]> => {
			const uri = uriOf(path);
			if (!uri) {
				throw new UserError(`Can't find file ${path}`);
			}
			return [Buffer.from(files[path]), uri];
		};
		const parse = async (path: string) => parseHoi4File((await read(path))[0].toString());
		mock.method(fileloader, "listFilesFromModOrHOI4", async (folder: string) =>
			Object.keys(files).filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1)));
		mock.method(fileloader, "getFilePathFromModOrHOI4", async (path: string) => uriOf(path));
		mock.method(fileloader, "readFileFromModOrHOI4", read);
		mock.method(fileloader, "parseHoi4FileCached", parse);
		mock.method(fileloader, "parseAndResolveHoi4FileCached", parse);
		mock.method(fileloader, "parseHoi4FileUncached", parse);
		mock.method(fileloader, "hoiFileExpiryToken", async () => "v1");
		mock.method(fileloader, "expiryToken", async () => "v1");
		mock.method(console, "error", () => undefined);
		handOver({
			workspace: { getConfiguration: () => ({ gfxIndex: false }) },
			window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined }) },
		});
		refreshFeatureFlags();
		_clearImageCachesForTest();
	});

	afterEach(() => {
		mock.restoreAll();
		refreshFeatureFlags();
		_clearImageCachesForTest();
	});

	for (const [name, Loader, file, content, spriteName, ownGfx] of previews) {
		it(`finds a picture of the ${name} preview in any .gfx file under interface/`, async () => {
			files[modGfx] = sprite(spriteName, "gfx/mod.png");
			if (ownGfx) {
				files[ownGfx] = sprite(spriteName, "gfx/game.png");
			}

			const { result, dependencies } = await new Loader(file, async () => content).load(new LoaderSession(false));

			// The mod's version of a picture the game has too is the one to draw.
			assert.strictEqual((await getSpriteByGfxName(spriteName, result.gfxFiles))?.width, modWidth);
			assert.ok(dependencies.includes(modGfx), "an edit to the file has to reach the open preview");
		});
	}

	// The index answers first then, so listing the whole folder would only slow the preview down.
	for (const name of ["technology", "GUI"]) {
		it(`leaves the search of the ${name} preview to the index when that is on`, async () => {
			const [, Loader, file, content] = previews.find((preview) => preview[0] === name)!;
			files[modGfx] = sprite("GFX_t", "gfx/mod.png");
			handOver({ workspace: { getConfiguration: () => ({ gfxIndex: true }) }, window: { createOutputChannel: () => ({ appendLine: () => undefined }) } });
			refreshFeatureFlags();

			const { result } = await new Loader(file, async () => content).load(new LoaderSession(false));

			assert.ok(!result.gfxFiles.includes(modGfx), result.gfxFiles.join(", "));
		});
	}

	it("finds focus overlays and the name bars of a style there too", async () => {
		files[modGfx] = sprite("GFX_overlay", "gfx/mod.png");
		files["interface/goals.gfx"] = sprite("GFX_overlay", "gfx/game.png");
		const loader = new FocusTreeLoader("common/national_focus/t.txt", async () =>
			"focus_tree = { id = t focus = { id = f overlay = GFX_overlay x = 0 y = 0 } }");

		const { result } = await loader.load(new LoaderSession(false));

		assert.strictEqual((await getFocusOverlayImage("GFX_overlay", result.overlayGfxFiles))?.width, modWidth);
		assert.strictEqual((await getFocusTitlebarImage("gold", { gold: "GFX_overlay" }, result.gfxFiles))?.width, modWidth);
	});
});
