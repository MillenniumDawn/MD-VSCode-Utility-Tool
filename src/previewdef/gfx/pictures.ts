import { mapLimit } from "../../util/common";
import { error } from "../../util/debug";
import { expiryToken, getFilePathFromModOrHOI4 } from "../../util/fileloader";
import { getImageByPath } from "../../util/image/imagecache";
import { uriToFilePathWhenPossible } from "../../util/vsccommon";
import type { PictureAnswer, PictureRequest } from "./protocol";

// Caps how many DDS/TGA decodes one request runs at once. Matches the focus tree's renderConcurrency.
const decodeConcurrency = 8;

/** Moves when the file behind a texture does, without reading it. Empty when there is none. */
export async function textureToken(texture: string): Promise<string> {
	try {
		let path = await getFilePathFromModOrHOI4(texture);
		// The same .dds stand-in for a missing .png or .tga that the image cache takes.
		if (path === undefined && texture.length > 4 && !texture.endsWith(".dds")) {
			path = await getFilePathFromModOrHOI4(texture.slice(0, -4) + ".dds");
		}
		return await expiryToken(path);
	} catch (e) {
		error(e);
		return "";
	}
}

/** The pictures the page asked for. A texture whose token the page already has is not decoded. */
export function loadPictures(requests: PictureRequest[]): Promise<PictureAnswer[]> {
	return mapLimit(requests, decodeConcurrency, async ({ texture, have }) => {
		const token = await textureToken(texture);
		if (have === token) {
			return { texture, token };
		}
		try {
			const image = await getImageByPath(texture);
			return {
				texture,
				token,
				picture: image
					? { uri: image.uri, width: image.width, height: image.height, path: uriToFilePathWhenPossible(image.path) }
					: null,
			};
		} catch (e) {
			error(e);
			return { texture, token, picture: null };
		}
	});
}
