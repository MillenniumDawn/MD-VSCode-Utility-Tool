import type * as vscode from "vscode";
import { parseHoi4File } from "../../hoiformat/hoiparser";
import {
	getSpriteTypes,
	SpriteType,
	CorneredTileSpriteType,
} from "../../hoiformat/spritetype";
import {
	readFileFromModOrHOI4,
	getFilePathFromModOrHOI4,
	hoiFileExpiryToken,
	expiryToken,
} from "../fileloader";
import { fnv1a32 } from "../hash";
import { PromiseCache } from "../cache";
import { cutFramesOffHost, decodeImageToPng, parseGfxOffHost } from "./imagedecoder";
import { Sprite, Image, CorneredTileSprite } from "./sprite";
import { localize } from "../i18n";
import { debug, error } from "../debug";
import { memoizeWithTtl, UserError } from "../common";
import { describeParseFailure, Logger } from "../logger";
import { getGfxContainerFile } from "../gfxindex";
import { getFlags } from "../featureflags";
import { assertDecodablePng, readImageSize } from "./converter";
export { Sprite, Image };

// Decoded PNG buffers are the heaviest thing in memory; bound the image and sprite caches by
// total bytes (least-recently-accessed eviction) so large texture packs can't grow them without
// limit. An entry weighs everything it retains -- the PNG buffer, the memoized data URI, and for
// a sprite its split frames and tiles -- and is re-weighed on access, since those are built
// lazily after the entry is cached. (Entry sizes vary ~1000x for images, so a count cap alone
// would not bound their RAM; the gfx map cache keeps one.)
const imageCacheMaxBytes = 128 * 1024 * 1024;
const imageCache = new PromiseCache<Image | undefined>({
	expireWhenChange: imageCacheExpiryToken,
	factory: getImage,
	life: 10 * 60 * 1000,
	maxBytes: imageCacheMaxBytes,
	weigher: (image) => image?.retainedBytes ?? 0,
});

// A sprite's weight includes its base image, which also sits in imageCache: the sprite keeps it
// alive after imageCache evicts it, so the two caps overlap rather than add.
const spriteCacheMaxBytes = 128 * 1024 * 1024;
const spriteCache = new PromiseCache<Sprite | undefined>({
	expireWhenChange: spriteCacheExpiryToken,
	factory: getSpriteByKey,
	life: 10 * 60 * 1000,
	maxSize: 128,
	maxBytes: spriteCacheMaxBytes,
	weigher: (sprite) => sprite?.retainedBytes ?? 0,
});

type GfxMap = Record<string, SpriteType | CorneredTileSpriteType>;

// Sized to hold every .gfx under interface/ across the mod, the game and its DLCs: the icon
// fallback scan and the inlay sprite scan each walk that whole list, and with a cap below its
// length the first file was evicted before the scan reached the last, so every icon parsed the
// tree again. The maps are small (a name and a texture path per sprite; the whole tree of
// Millennium Dawn plus vanilla is ~80k sprites, ~25 MB) but not fixed in size, so a byte limit
// backs the count. A map's weight is fixed when it is built, so it is computed once there.
const gfxMapWeights = new WeakMap<GfxMap, number>();
const gfxMapCache = new PromiseCache<GfxMap>({
	expireWhenChange: (path) => hoiFileExpiryToken(path),
	factory: loadGfxMap,
	life: 10 * 60 * 1000,
	maxSize: 1024,
	maxBytes: 64 * 1024 * 1024,
	weigher: (gfxMap) => gfxMapWeights.get(gfxMap) ?? 0,
});

/** What a page needs to lay a sprite out, and to know its texture changed, without decoding it. */
export interface SpriteTextureInfo {
	width: number;
	height: number;
	// Moves with the texture's path and modification time. Hashed, so no local path reaches a page.
	version: number;
}

// Only the size and the version are kept; the file's bytes are dropped.
const textureInfoCache = new PromiseCache<SpriteTextureInfo | undefined>({
	expireWhenChange: async (texturefile) =>
		expiryToken((await resolveTexture(texturefile))?.realPath),
	factory: readTextureInfo,
	life: 10 * 60 * 1000,
	// A render can follow a texture change at once, and a stale version would leave the page as is.
	nonExpireLife: 0,
	maxSize: 1024,
});

/**
 * The files that may define a sprite the gfx index does not know. The index holds every .gfx file
 * under interface/, so with it on only the others are left: those that a setting, the .mod file or a
 * `#!gfx:` marker names by hand.
 */
function filesToSearch(gfxFilePaths: string[]): string[] {
	return getFlags().gfxIndex ? gfxFilePaths.filter((path) => !/^interface[\\/]/i.test(path)) : gfxFilePaths;
}

/**
 * The size and version of the texture behind a sprite, looked up as getSpriteByGfxName does.
 * Undefined when the sprite or its texture is missing, or the texture's header is unreadable.
 */
export async function getSpriteTextureInfo(
	name: string,
	gfxFilePaths: string[],
): Promise<SpriteTextureInfo | undefined> {
	const indexed = await getGfxContainerFile(name);
	const candidates = indexed ? [indexed] : filesToSearch(gfxFilePaths);
	for (const gfxFilePath of candidates) {
		const sprite = (await gfxMapCache.get(gfxFilePath))[name];
		const info = sprite && (await textureInfoCache.get(sprite.texturefile));
		if (info) {
			return info;
		}
	}
	return undefined;
}

/**
 * Which file each of these sprites draws right now, and when that file was last written, looked up
 * as getSpriteByGfxName does. Empty for a sprite without a picture. No picture is read for it, so it
 * is cheap enough to ask after every edit whether a page still shows the right ones.
 */
export async function getSpriteSources(
	names: readonly string[],
	gfxFilePaths: string[],
): Promise<string[]> {
	// A marker or setting can name a file outside the index's interface/ root.
	const candidates = getFlags().gfxIndex ? gfxFilePaths.filter(path => !/^interface[\\/]/i.test(path)) : gfxFilePaths;
	const gfxMaps = candidates.length ? await gfxMapsMemo(candidates.join("\n")) : [];
	return Promise.all(names.map(async (name) => {
		const indexed = await getGfxContainerFile(name);
		for (const gfxMap of indexed ? [await gfxMapCache.get(indexed)] : gfxMaps) {
			const texturefile = gfxMap[name]?.texturefile;
			const source = texturefile && await getTextureSource(texturefile);
			if (source) {
				return source;
			}
		}
		return "";
	}));
}

/** The same for a texture named by path, as getImageByPath would load it. */
export async function getTextureSource(texturefile: string): Promise<string> {
	try {
		return await expiryToken((await resolveTexture(texturefile))?.realPath);
	} catch {
		// Deleted between the two looks at it, so there is no picture.
		return "";
	}
}

/** The size and version of a texture named by path, as getImageByPath would load it. */
export function getTextureInfo(texturefile: string): Promise<SpriteTextureInfo | undefined> {
	return textureInfoCache.get(texturefile);
}

// The same .dds fallback getImage takes for a .png or .tga that is not there.
async function resolveTexture(
	texturefile: string,
): Promise<{ path: string; realPath: vscode.Uri } | undefined> {
	let path = texturefile;
	let realPath = await getFilePathFromModOrHOI4(path);
	if (!realPath && path.length > 4 && !path.endsWith(".dds")) {
		path = path.slice(0, -4) + ".dds";
		realPath = await getFilePathFromModOrHOI4(path);
	}
	return realPath && { path, realPath };
}

async function readTextureInfo(texturefile: string): Promise<SpriteTextureInfo | undefined> {
	try {
		const resolved = await resolveTexture(texturefile);
		if (!resolved) {
			return undefined;
		}
		// Passing the resolved path keeps a header read out of the file content cache.
		const [buffer] = await readFileFromModOrHOI4(resolved.path, undefined, resolved.realPath);
		return {
			...readImageSize(buffer, resolved.path),
			version: fnv1a32(await expiryToken(resolved.realPath)),
		};
	} catch (e) {
		if (!(e instanceof UserError)) {
			error("Failed to get image " + texturefile);
			error(e);
		} else {
			debug(e);
		}
		return undefined;
	}
}

/**
 * The sprites a .gfx file defines, by name. Shared with the icon resolution, so a scan that
 * reads a file here leaves it warm for the sprites drawn from it later in the same render. The
 * map is shared and read-only; a file that fails to parse yields an empty map.
 */
export function getGfxSpriteMap(gfxFilePath: string): Promise<Readonly<GfxMap>> {
	return gfxMapCache.get(gfxFilePath);
}

// Diagnostic counters for profiling focus-tree icon resolution. They separate "searching" cost
// (index misses + fallback-scan iterations) from "conversion" cost (DDS/TGA->PNG decodes,
// offloaded to a worker with a sync fallback). Reset before a render and dumped after, behind the
// debug() flag.
export const iconResolveStats = {
	indexMiss: 0,
	scanIterations: 0,
	gfxMapParses: 0,
	imageDecodes: 0,
	imageDecodeMs: 0,
};

// The sprite maps of a whole .gfx file list, so each icon of a render looks its name up in them
// rather than asking the caches about every file. The TTL stacks on the expiry checks behind
// gfxMapCache, and the sum has to stay under the second a preview waits before it redraws for an
// edited .gfx.
const gfxMapsMemo = memoizeWithTtl(
	(paths: string) => Promise.all(paths.split("\n").filter(Boolean).map((path) => gfxMapCache.get(path))),
	{ ttl: 200, maxSize: 8 },
);

export function resetIconResolveStats(): void {
	iconResolveStats.indexMiss = 0;
	iconResolveStats.scanIterations = 0;
	iconResolveStats.gfxMapParses = 0;
	iconResolveStats.imageDecodes = 0;
	iconResolveStats.imageDecodeMs = 0;
}

// Test-only: drop the image/sprite/gfx-map caches so a headless loader test
// starts clean (the module-level caches otherwise persist across tests in one process).
export function _clearImageCachesForTest(): void {
	imageCache.clear();
	spriteCache.clear();
	gfxMapCache.clear();
	textureInfoCache.clear();
	gfxMapsMemo.clear();
}

export function getImageByPath(
	relativePath: string,
): Promise<Image | undefined> {
	return imageCache.get(relativePath);
}

export async function getSpriteByGfxName(
	name: string,
	gfxFilePath: string | string[],
): Promise<Sprite | undefined> {
	const pathFromIndex = await getGfxContainerFile(name);
	if (pathFromIndex) {
		return await spriteCache.get(pathFromIndex + "?" + name);
	}

	iconResolveStats.indexMiss++;

	if (Array.isArray(gfxFilePath)) {
		const candidates = filesToSearch(gfxFilePath);
		const gfxMaps = await gfxMapsMemo(candidates.join("\n"));
		for (const [i, path] of candidates.entries()) {
			iconResolveStats.scanIterations++;
			// A sprite whose texture is missing does not end the scan: a later file may define it too.
			if (gfxMaps[i]?.[name] !== undefined) {
				const result = await spriteCache.get(path + "?" + name);
				if (result !== undefined) {
					return result;
				}
			}
		}
	} else if (filesToSearch([gfxFilePath]).length > 0) {
		return await spriteCache.get(gfxFilePath + "?" + name);
	}
	return undefined;
}

// The file that was read can be a .dds standing in for a missing .png or .tga, so the token covers it
// as well as the requested path, which still moves when that .png or .tga is added.
async function imageCacheExpiryToken(
	relativePath: string,
	imagePromise: Promise<Image | undefined>,
): Promise<string> {
	const requestedToken = await hoiFileExpiryToken(relativePath);
	const image = await imagePromise;
	return image ? `${requestedToken}:${await readFileToken(image)}` : requestedToken;
}

// A picture deleted since it was read is a change, not a failure. The path tells one deleted file from
// another, so losing a .tga and then the .dds that replaced it is two changes.
function readFileToken(image: Image): Promise<string> {
	return expiryToken(image.path).catch(() => `${image.path}@gone`);
}

async function spriteCacheExpiryToken(
	key: string,
	spritePromise: Promise<Sprite | undefined>,
): Promise<string> {
	const [gfxFilePath = "", name = ""] = key.split("?");
	// Read before the sprite settles, so an edit made while it loads still moves the token. The
	// texture's own token moves when it is edited and when a missing one appears. A .dds standing in
	// for it is only known once the sprite has loaded, so that part comes last.
	const gfxToken = await hoiFileExpiryToken(gfxFilePath);
	const texturefile = (await gfxMapCache.get(gfxFilePath))[name]?.texturefile;
	const textureToken = texturefile === undefined ? "" : await hoiFileExpiryToken(texturefile);
	const sprite = await spritePromise;
	if (sprite) {
		return `${gfxToken}:${textureToken}:${await readFileToken(sprite.image)}`;
	}
	return `${gfxToken}:${textureToken}`;
}

function getSpriteByKey(key: string): Promise<Sprite | undefined> {
	const [gfxFilePath = "", name = ""] = key.split("?");
	return getSpriteByGfxNameImpl(name, gfxFilePath);
}

async function getSpriteByGfxNameImpl(
	name: string,
	gfxFilePath: string,
): Promise<Sprite | undefined> {
	const gfxMap = await gfxMapCache.get(gfxFilePath);
	const sprite = gfxMap[name];

	if (sprite === undefined) {
		return undefined;
	}

	const image = await imageCache.get(sprite.texturefile);
	if (image === undefined) {
		return undefined;
	}

	const result = "bordersize" in sprite
		? new CorneredTileSprite(name, image, sprite.noofframes, sprite.size, sprite.bordersize)
		: new Sprite(name, image, sprite.noofframes);
	// Cutting a frame on the host decodes the whole strip there, which freezes the editor for a
	// large one.
	if (result.noOfFrames > 1) {
		const frames = await cutFramesOffHost(image.pngBuffer, result.noOfFrames);
		if (frames) {
			result.adoptFrames(frames);
		}
	}
	return result;
}

async function getImage(relativePath: string): Promise<Image | undefined> {
	let readFileResult: [Buffer, vscode.Uri] | undefined = undefined;
	try {
		readFileResult = await readFileFromModOrHOI4(relativePath);
	} catch (e) {
		if (!(e instanceof UserError)) {
			error("Failed to get image " + relativePath);
			error(e);
		} else {
			debug(e);
		}

		if (relativePath.length <= 4 || relativePath.endsWith(".dds")) {
			return undefined;
		}

		// in case .png or .tga not exist but .dds exist
		relativePath = relativePath.substr(0, relativePath.length - 4) + ".dds";
	}

	try {
		const [buffer, realPath] =
			readFileResult ?? (await readFileFromModOrHOI4(relativePath));
		let pngBuffer: Buffer;
		let width: number;
		let height: number;

		relativePath = relativePath.toLowerCase();
		const decodeStart = Date.now();
		if (relativePath.endsWith(".dds")) {
			({ pngBuffer, width, height } = await decodeImageToPng(buffer, "dds"));
		} else if (relativePath.endsWith(".tga")) {
			({ pngBuffer, width, height } = await decodeImageToPng(buffer, "tga"));
		} else if (relativePath.endsWith(".png")) {
			// PNG passthrough: only chunk headers are read, never a full inflate.
			pngBuffer = buffer;
			({ width, height } = assertDecodablePng(buffer));
		} else {
			throw new UserError("Unsupported image type: " + relativePath);
		}
		iconResolveStats.imageDecodes++;
		iconResolveStats.imageDecodeMs += Date.now() - decodeStart;

		return new Image(pngBuffer, width, height, realPath);
	} catch (e) {
		if (!(e instanceof UserError)) {
			error("Failed to get image " + relativePath);
			error(e);
		} else {
			debug(e);
		}
		return undefined;
	}
}

async function loadGfxMap(path: string): Promise<GfxMap> {
	const gfxMap: GfxMap = {};
	let weight = 0;
	try {
		iconResolveStats.gfxMapParses++;
		const [buffer, realPath] = await readFileFromModOrHOI4(path);
		const spriteTypes = await parseGfxOffHost(buffer) ?? getSpriteTypes(parseHoi4File(
				buffer.toString("utf-8"),
				localize("infile", "In file {0}:\n", realPath),
				{ closeBlocksAtEof: true },
			));

		for (const spriteType of spriteTypes) {
			gfxMap[spriteType.name] = spriteType;
			weight += (spriteType.name.length + spriteType.texturefile.length) * 2 + 96;
		}
	} catch (e) {
		// The output channel is the only trace a broken .gfx leaves when the icon fallback scan or
		// the inlay sprite scan reads through this cache (issue #182). This line names the file; the
		// error call writes the stack to the channel and console.
		Logger.error(`Cannot parse ${path}: ${describeParseFailure(e)}`);
		error(e);
	}

	gfxMapWeights.set(gfxMap, weight);
	return gfxMap;
}
