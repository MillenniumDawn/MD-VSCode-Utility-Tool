// Kept apart from sprite.ts, which brings in pngjs, so a webview bundle can use it.

// noofframes comes straight from the .gfx file: 0 would make the frame width Infinity, and more
// frames than the texture has columns would cut zero-width frames that pngjs refuses to blit.
export function effectiveFrameCount(
	noOfFrames: number,
	imageWidth: number,
): number {
	const frames = Math.floor(noOfFrames);
	if (!Number.isFinite(frames) || frames < 1) {
		return 1;
	}
	return Math.min(frames, Math.max(1, Math.floor(imageWidth)));
}
