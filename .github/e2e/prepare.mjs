// prepare.mjs <folder> [Millennium Dawn checkout]: writes the small mods with their pictures, a game
// folder with one picture, a parent mod, and the folder that opens in Restricted Mode.
import fs from "node:fs";
import path from "node:path";

const [root, md] = process.argv.slice(2).map(argument => path.resolve(argument));
const here = import.meta.dirname;
const slash = file => file.replaceAll("\\", "/");

function write(file, content) {
	const target = path.join(root, file);
	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, content);
}

/** An uncompressed 32-bit .dds in one color with a white frame. */
function dds(file, [red, green, blue], width = 94, height = 84) {
	const data = Buffer.alloc(128 + width * height * 4);
	data.write("DDS ", 0, "latin1");
	const header = [124, 0x100f, height, width, width * 4];
	header.forEach((value, i) => data.writeUInt32LE(value, 4 + i * 4));
	[32, 0x41, 0, 32, 0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000].forEach((value, i) => data.writeUInt32LE(value, 76 + i * 4));
	data.writeUInt32LE(0x1000, 108);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
			data.set(edge ? [255, 255, 255, 255] : [blue, green, red, 255], 128 + (y * width + x) * 4);
		}
	}
	write(file, data);
}

const sprites = entries => `spriteTypes = {\n${entries.map(([name, file]) => `\tspriteType = { name = "${name}" texturefile = "${file}" }\n`).join("")}}\n`;
const yellow = [213, 170, 24], blue = [38, 90, 200], green = [30, 160, 60], red = [200, 60, 40], violet = [150, 50, 170];

fs.rmSync(root, { recursive: true, force: true });
fs.cpSync(path.join(here, "mods"), path.join(root, "mods"), { recursive: true });
dds("mods/live/gfx/lv/a.dds", yellow);
dds("mods/live/gfx/lv/b.dds", blue);
dds("mods/live/gfx/lv/new.dds", violet);
dds("mods/extra/gfx/a.dds", yellow, 87, 87);
dds("mods/extra/gfx/b.dds", blue);
dds("mods/small texts/gfx/interface/my icon.dds", blue, 100, 88);
for (const [name, color, width, height] of [["regular", blue, 183, 84], ["small", green, 72, 72], ["sub", red, 35, 26], ["sub_a", yellow, 24, 20], ["sub_b", yellow, 24, 20], ["sub_c", yellow, 24, 20], ["sub_d", yellow, 24, 20]]) {
	dds(`mods/small-boxes/gfx/${name}.dds`, color, width, height);
}
const boxes = path.join(root, "mods/small-boxes/interface/w104.gfx");
fs.writeFileSync(boxes, fs.readFileSync(boxes, "utf8").replaceAll(".png", ".dds"));

write("game/interface/goals.gfx", sprites([["GFX_goal_game", "gfx/interface/goals/game.dds"]]));
dds("game/gfx/interface/goals/game.dds", green);
write("parent/descriptor.mod", 'name="Parent"\nversion="1"\nsupported_version="1.17.*"\n');
write("parent/interface/parent.gfx", sprites([["GFX_lv_parent", "gfx/parent.dds"]]));
dds("parent/gfx/parent.dds", red);
write("user/mod/parent.mod", `name="Parent"\npath="${slash(path.join(root, "parent"))}"\nsupported_version="1.17.*"\n`);
write("user/dlc_load.json", '{"enabled_mods":["mod/parent.mod"],"disabled_dlcs":[]}');

write("mods/restricted/first.mod", 'name="First"\n');
write("mods/restricted/second.mod", 'name="Second"\n');
write("mods/restricted/common/national_focus/a.txt", "focus_tree = {\n\tid = a_tree\n\tcountry = { factor = 0 }\n\tfocus = { id = a_one icon = GFX_goal_game x = 1 y = 0 cost = 10 }\n}\n");
write("mods/restricted/.vscode/settings.json", JSON.stringify({
	"mdHoi4Utilities.installPath": path.join(root, "nowhere"),
	"mdHoi4Utilities.modFile": path.join(root, "mods/restricted/second.mod"),
	"mdHoi4Utilities.previewWheel": "zoom",
	"mdHoi4Utilities.auditor.reportFolder": path.join(root, "elsewhere"),
}, undefined, 2));

// The real interface files, which are too long to keep here.
if (md) {
	for (const [file, mods] of [["countrytechtreeview.gui", ["live", "extra"]], ["powerbalanceview.gui", ["live"]]]) {
		for (const mod of mods) {
			fs.copyFileSync(path.join(md, "interface", file), path.join(root, "mods", mod, "interface", file));
		}
	}
}
console.log(`wrote ${root}`);
