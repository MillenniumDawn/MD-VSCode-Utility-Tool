import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

// These settings decide where every file the extension reads comes from. The extension runs in
// untrusted workspaces and activates on workspaceContains:, so merely opening a hostile repo
// activates it -- and without this declaration that repo's own .vscode/settings.json could silently
// repoint all of those reads. Issue #221.
const restricted = [
	"mdHoi4Utilities.installPath",
	"mdHoi4Utilities.modFile",
	"mdHoi4Utilities.parentModPaths",
	"mdHoi4Utilities.userDataPath",
	"mdHoi4Utilities.inlayWindowGfxRoots",
	"mdHoi4Utilities.focusOverlayGfxFiles",
	"mdHoi4Utilities.focusIconCatalogGfxFiles",
	"mdHoi4Utilities.decisionGfxFiles",
	"mdHoi4Utilities.ideaPlaceholderIcon",
	"mdHoi4Utilities.modifierFormatFiles",
	"mdHoi4Utilities.technologyGfxRoots",
	// Where the focus tree audit writes its report: a hostile repo could point it anywhere.
	"mdHoi4Utilities.auditor.reportFolder",
];

describe("package.json untrusted workspace capabilities", () => {
	const packageJson = JSON.parse(
		fs.readFileSync(
			path.join(__dirname, "..", "..", "..", "package.json"),
			"utf8",
		),
	);

	it("restricts the settings that redirect where files are read from", () => {
		const untrusted = packageJson.capabilities?.untrustedWorkspaces;
		assert.ok(untrusted, "expected capabilities.untrustedWorkspaces");
		assert.deepStrictEqual(
			[...(untrusted.restrictedConfigurations as string[])].sort(),
			[...restricted].sort(),
		);
	});

	// VS Code reads restrictedConfigurations only for "limited". With `true` it ignored the list and
	// said nothing, so every setting above still applied in Restricted Mode. Issue #1085.
	it("declares limited support, the only value that applies the list", () => {
		const untrusted = packageJson.capabilities.untrustedWorkspaces;
		assert.strictEqual(untrusted.supported, "limited");
		assert.match(untrusted.description, /^%[\w.]+%$/, "\"limited\" needs a description to show");
	});

	// A rename that misses the list above would leave the setting unrestricted and say nothing.
	it("names settings the extension actually contributes", () => {
		const contributed = packageJson.contributes.configuration.flatMap(
			(c: any) => Object.keys(c.properties as Record<string, unknown>),
		);

		for (const setting of restricted) {
			assert.ok(
				contributed.includes(setting),
				`${setting} is restricted but not contributed`,
			);
		}
	});
});
