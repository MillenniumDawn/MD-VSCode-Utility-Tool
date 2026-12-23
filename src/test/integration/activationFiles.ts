/** A file for each activation event, at the top of a mod folder and in a mod nested below it. */
export const previewFiles = [
	"common/national_focus/sov.txt",
	"common/characters/sov.txt",
	"common/bop/sov.txt",
	"common/decisions/sov.txt",
	"common/ideas/sov.txt",
	"common/military_industrial_organization/organizations/sov.txt",
	"common/technologies/sov.txt",
	"events/sov.txt",
	"interface/sov.gfx",
	"interface/sov.gui",
	"interface/sub/sov.gfx",
	"interface/sub/sov.gui",
	"map/default.map",
].flatMap(file => [file, `mods/example/${file}`]);

/** Files no preview opens. */
export const otherFiles = ["scratch/sov_notes.md", "mods/example/scratch/sov_notes.txt"];
