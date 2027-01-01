# Architecture

How a file in the editor becomes a preview, and where to look when you change one.

## The pieces

| Folder | What it holds |
| --- | --- |
| `src/extension.ts` | The entry point. The only file that imports `vscode` as a value. |
| `src/hoiformat/` | The parser for Paradox script, and the schema layer that turns its nodes into typed objects. |
| `src/previewdef/` | One folder per preview, plus the shared preview base classes. |
| `src/util/` | File lookup, indexes, images, localisation, settings and the shared GUI renderer (`hoi4gui/`). |
| `webviewsrc/` | The code that runs inside the preview page. One bundle per preview, listed in `scripts/webview-entries.ts`. |
| `resource/` | CSS and icons for the pages. |
| `scripts/` | Build, test, benchmark and release tooling. Not shipped. |
| `compat/` | What the previews are checked against: a manifest of base game names, and real mods. |

Webpack builds the desktop extension, the image worker, the webview bundles and a web build for
vscode.dev. Code that needs Node sits inside `if (!IS_WEB_EXT)`, so the web build drops it.

## From file to page

1. **Match.** `previewFiles` in `src/previewdef/definition.ts` says which files each preview
   takes, by folder, extension or content. `PreviewManager` opens the preview and routes edits to it.
2. **Load.** The preview's `loader.ts` parses the file and everything it needs: other script files,
   `.gfx`, `.gui`. It returns a result and the list of files it read (`dependencies`).
   A `LoaderSession` makes sure each file is loaded once per refresh.
3. **Build.** `contentbuilder.ts` turns the result into a payload (plain data) and the page HTML.
   Sprites are resolved here, through `src/util/image/imagecache.ts`.
4. **Draw.** The bundle in `webviewsrc/` reads the payload and draws it. It cannot read files.
   It asks the host by message for anything it still needs, such as pictures that scroll into view.

## Refreshing

`UpdateablePreviewBase` (`src/previewdef/updateablepreview.ts`) decides what an edit does to an open
page. It hashes the new render and then skips it, posts it to the page, or replaces the page.
Replacing loses scroll and zoom, so it is the last choice.

An edit to a file in `dependencies` refreshes the preview with `dependencyChanged` set. Two rules
follow for a new loader:

- Report every file you read. A file that is not reported never triggers a refresh.
- Force a reload when `dependencyChanged` is set. The preview's own text did not change, so the
  normal check would keep the cached result. `renderLoaderFile` does this.

`PreviewManager` refreshes every open preview the same way when its files may now come from somewhere
else: the game folder, the DLC setting, the mod file, the parent mods or the workspace folders
changed, or a `.gfx` file was created or deleted.

The focus tree renders in two passes: the structure first, with placeholder icons, then the real
icons. An edit sends the icons again only when a name or a dependency changed, or when a picture on
disk did, which it checks once the edit is on the page.

A render first has the indexes take in the edits they are holding back (`flushIndexEdits`), and a
lookup waits until they are read, so a preview never draws from an index older than the edit.

## Finding files

`src/util/fileloader.ts` answers "which file does the game read for this path". It looks in the
workspace, then the parent mods, then the base game and its DLC, and honours `replace_path`.
Always go through it. A path joined by hand misses parent mods and DLC.

## Caches and indexes

- Parsed files, sprites and pictures are kept in `PromiseCache` objects (`src/util/cache.ts`).
  Entries expire on last use and are checked against the file's modification time.
  Cached parse trees are shared, so never change one.
- The parse cache holds 64 files. A scan over more files than that must keep its own smaller result
  and parse with `parseHoi4FileUncached`, or it pushes out everything the previews use.
- The four indexes (sprites, localisation, shared focuses, idea swaps) share one implementation:
  `indexFactory.ts` for the lifecycle, `indexBuild.ts` for the progress and its Cancel, `indexHalf.ts`
  for a build, `indexCache.ts` for the copy on disk, `indexWatchers.ts` for changes.
  [Performance and troubleshooting](performance-troubleshooting.md)
  describes how they behave for a user.
- An index calls the listeners of `onDidUpdate` once it holds a change. The previews that show
  localised text render again on it, because no loader lists the `.yml` files those texts came from.

## Images

`.dds` and `.tga` files are decoded to PNG on worker threads (`src/util/image/imagedecoder.ts`), and
on the host when no worker is available. Large `.gfx` files are parsed on the same workers.

## Tests

New tests go in `src/test/unit`, at the same path as the source file. The rest of `src/test` is the
older suite. The [validation guide](contributing-validation.md) lists the commands, and
[AGENTS.md](../AGENTS.md) lists the mistakes a passing suite does not catch in a preview.
