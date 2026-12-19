import * as assert from "node:assert/strict";
import * as path from "node:path";
import { mock } from "node:test";
import { parseHoi4File } from "../../../../../hoiformat/hoiparser";
import { convertNodeToJson, SchemaDef } from "../../../../../hoiformat/schema";
import { ResourceDefinitionLoader } from "../../../../../previewdef/worldmap/loader/resource";
import { TerrainDefinitionLoader } from "../../../../../previewdef/worldmap/loader/terrain";
import { UserError } from "../../../../../util/common";
import * as debug from "../../../../../util/debug";
import * as fileloader from "../../../../../util/fileloader";
import * as gfxindex from "../../../../../util/gfxindex";
import * as imagecache from "../../../../../util/image/imagecache";
import { LoaderSession } from "../../../../../util/loader/loader";

describe("world map definition folders with a broken script", () => {
	afterEach(() => mock.restoreAll());
	for (const [folder, root, LoaderType] of [
		["common/terrain", "categories", TerrainDefinitionLoader],
		["common/resources", "resources", ResourceDefinitionLoader],
	] as const) {
		it(`caches a syntax warning until the file changes in ${folder}, but retries I/O`, async () => {
			const target = path.join(folder, "mod.txt");
			const sibling = path.join(folder, "base.txt");
			const script = (key: string) => `${root} = { ${key} = {} }`;
			let content = script("old");
			let transient = false;
			let version = 1;
			let targetReads = 0;
			let siblingReads = 0;
			mock.method(debug, "error", () => {});
			mock.method(fileloader, "listFilesFromModOrHOI4", async () => ["base.txt", "mod.txt"]);
			mock.method(fileloader, "hoiFileExpiryToken", async (file: string) => String(file === target ? version : 1));
			mock.method(gfxindex, "getGfxContainerFile", async () => "resource.gfx");
			mock.method(imagecache, "getGfxSpriteMap", (async () => ({
				GFX_resources_strip: { texturefile: "resource.dds" },
			})) as never);
			mock.method(imagecache, "getSpriteByGfxName", async () => undefined);
			mock.method(fileloader, "hoiFilesExpiryToken", async () => "sprites-v1");
			mock.method(fileloader, "readFileFromModOrHOI4AsJson", async <T>(file: string, schema: SchemaDef<T>) => {
				if (file === target) {
					targetReads++;
					if (transient) { throw new UserError("temporarily unreadable"); }
					return convertNodeToJson<T>(parseHoi4File(content), schema);
				}
				assert.equal(file, sibling);
				siblingReads++;
				return convertNodeToJson<T>(parseHoi4File(script("base")), schema);
			});

			const loader = new LoaderType();
			const load = () => loader.load(new LoaderSession(false));
			const good = await load();
			assert.deepEqual(good.result.map(entry => entry.name), ["base", "old"]);
			content = `${root} = {`;
			version++;
			const broken = await load();
			assert.deepEqual(broken.result.map(entry => entry.name), ["base"]);
			assert.equal(broken.warnings.length, 1);
			assert.deepEqual(broken.warnings[0]?.relatedFiles, [target]);
			assert.match(broken.warnings[0]!.text, /Expect a '}'/);
			if (folder === "common/resources") {
				assert.deepEqual(broken.dependencies, [folder + "/*", "resource.gfx", "resource.dds"]);
			}
			for (let i = 0; i < 5; i++) {
				assert.strictEqual(await load(), broken);
			}
			assert.equal(targetReads, 2);
			content = script("repaired");
			version++;
			transient = true;
			const unavailable = await load();
			assert.deepEqual(unavailable.result.map(entry => entry.name), ["base"]);
			assert.match(unavailable.warnings[0]!.text, /temporarily unreadable/);
			transient = false; // no edit: the same revision must still retry.
			const repaired = await load();
			assert.deepEqual(repaired.result.map(entry => entry.name), ["base", "repaired"]);
			assert.deepEqual(repaired.warnings, []);
			assert.equal(targetReads, 4);
			assert.equal(siblingReads, 1);
		});
	}
});
