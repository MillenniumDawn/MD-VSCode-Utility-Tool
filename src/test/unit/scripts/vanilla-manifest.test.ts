import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";

const cli = path.resolve(__dirname, "../../../../../scripts/vanilla-manifest.ts");

describe("vanilla-manifest", () => {
	it("collects only direct names from sprite declarations in a synthetic install", () => {
		const install = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-manifest-"));
		try {
			fs.mkdirSync(path.join(install, "interface"), { recursive: true });
			fs.writeFileSync(path.join(install, "interface", "sprites.gfx"), `
# name = GFX_comment
SpriteTypes = {
	SpriteType = {
		name = "GFX_sprite"
		quoted_open = "{"
		quoted_close = "}"
		other = { name = GFX_nested }
	}
	corneredTileSpriteType = { name = GFX_corner }
	frameAnimatedSpriteType = { name = "GFX_animated" }
	textSpriteType = { name = GFX_text }
	progressBarType = { name = "GFX_progress" }
	circularProgressBarType = { name = GFX_circular }
	maskedShieldType = { name = GFX_masked }
	pieChartType = { name = GFX_pie }
	LineChartType = { name = GFX_line }
	arrowType = { name = GFX_arrow }
	guiType = { name = GFX_not_a_sprite }
	SpriteType = { texture = "# { name = GFX_in_string }" name = "GFX_sprite" }
}
guiTypes = { spriteTypes = { spriteType = { name = GFX_wrong_parent } } }
`);
			const output = path.join(install, "manifest.json.gz");
			const result = spawnSync(process.execPath, [cli, install, "--out", output], { encoding: "utf8" });
			assert.equal(result.status, 0, result.stderr);
			const manifest = JSON.parse(zlib.gunzipSync(fs.readFileSync(output)).toString("utf8"));
			assert.deepEqual(manifest.sprites, [
				"GFX_animated",
				"GFX_arrow",
				"GFX_circular",
				"GFX_corner",
				"GFX_line",
				"GFX_masked",
				"GFX_pie",
				"GFX_progress",
				"GFX_sprite",
				"GFX_text",
			]);
		} finally {
			fs.rmSync(install, { recursive: true, force: true });
		}
	});
});
