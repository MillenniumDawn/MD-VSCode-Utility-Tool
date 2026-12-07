export const sharedWebviewChunk = "common.js";

export const webviewEntries = {
	focustree: "./webviewsrc/focustree.ts",
	gfx: "./webviewsrc/gfx.ts",
	techtree: "./webviewsrc/techtree.ts",
	worldmap: "./webviewsrc/worldmap/index.ts",
	eventtree: "./webviewsrc/eventtree.ts",
	guipreview: "./webviewsrc/guipreview.ts",
	miopreview: "./webviewsrc/miopreview.ts",
	ideapreview: "./webviewsrc/ideapreview.ts",
	decisiontree: "./webviewsrc/decisiontree.ts",
	characterpreview: "./webviewsrc/characterpreview.ts",
	boppreview: "./webviewsrc/boppreview.ts",
	focusiconcatalog: "./webviewsrc/focusiconcatalog.ts",
};

export const webviewEntryFiles = Object.keys(webviewEntries).map((name) => `${name}.js`);
