import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock } from "node:test";
import * as zlib from "node:zlib";

const cli = path.resolve(__dirname, "../../../../../scripts/vanilla-manifest.ts");

const nodeFs = require("node:fs") as typeof import("node:fs");

const { buildManifest } = require("../../../../../scripts/vanilla-manifest.ts") as {
	buildManifest: (installDir: string) => { version: string; files: string[]; dirs: string[]; sprites: string[] };
};

describe("vanilla-manifest", () => {
	afterEach(() => mock.restoreAll());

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

	// chmod cannot stop a test running as root, so the unreadable folder comes from the readdir
	// call itself: one path fails its read and every other read goes to the real fs, which keeps a
	// missing optional root a genuine ENOENT.
	function blockReaddir(blocked: string, code: "EACCES" | "ENOENT") {
		const realReaddir = nodeFs.readdirSync;
		const reason = code === "EACCES" ? "permission denied" : "no such file or directory";
		mock.method(nodeFs, "readdirSync", (dir: string, options?: unknown) => {
			if (dir === blocked) {
				const error = new Error(`${code}: ${reason}, scandir '${dir}'`) as NodeJS.ErrnoException;
				error.code = code;
				throw error;
			}
			return realReaddir(dir, options as never);
		});
	}

	function assertFailsFor(install: string, blocked: string) {
		assert.throws(
			() => buildManifest(install),
			(error: unknown) => error instanceof Error && error.message.includes(blocked),
			`expected a failure naming ${blocked}`,
		);
	}

	it("fails with the path when an install root cannot be read", () => {
		const install = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-manifest-"));
		try {
			fs.mkdirSync(path.join(install, "interface"), { recursive: true });
			fs.writeFileSync(path.join(install, "interface", "sprites.gfx"), "SpriteTypes = {}");
			fs.mkdirSync(path.join(install, "map"), { recursive: true });
			const blocked = path.join(install, "map");
			blockReaddir(blocked, "EACCES");
			assertFailsFor(install, blocked);
		} finally {
			fs.rmSync(install, { recursive: true, force: true });
		}
	});

	it("fails with the path when a discovered subfolder cannot be read", () => {
		const install = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-manifest-"));
		try {
			fs.mkdirSync(path.join(install, "interface"), { recursive: true });
			fs.writeFileSync(path.join(install, "interface", "sprites.gfx"), "SpriteTypes = {}");
			fs.mkdirSync(path.join(install, "interface", "locked"), { recursive: true });
			const blocked = path.join(install, "interface", "locked");
			blockReaddir(blocked, "EACCES");
			assertFailsFor(install, blocked);
		} finally {
			fs.rmSync(install, { recursive: true, force: true });
		}
	});

	it("fails when a discovered subfolder vanishes before its read", () => {
		const install = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-manifest-"));
		try {
			fs.mkdirSync(path.join(install, "interface"), { recursive: true });
			fs.writeFileSync(path.join(install, "interface", "sprites.gfx"), "SpriteTypes = {}");
			fs.mkdirSync(path.join(install, "interface", "vanished"), { recursive: true });
			const blocked = path.join(install, "interface", "vanished");
			blockReaddir(blocked, "ENOENT");
			assertFailsFor(install, blocked);
		} finally {
			fs.rmSync(install, { recursive: true, force: true });
		}
	});

	it("still skips a root the install does not have", () => {
		const install = fs.mkdtempSync(path.join(os.tmpdir(), "vanilla-manifest-"));
		try {
			fs.mkdirSync(path.join(install, "interface"), { recursive: true });
			fs.writeFileSync(path.join(install, "interface", "sprites.gfx"), "SpriteTypes = {}");
			const manifest = buildManifest(install);
			assert.deepEqual(manifest.files, ["interface/sprites.gfx"]);
			assert.ok(!manifest.dirs.includes("common"), "a missing root must not be listed");
		} finally {
			fs.rmSync(install, { recursive: true, force: true });
		}
	});
});
