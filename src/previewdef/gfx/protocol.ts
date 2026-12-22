// What the GFX preview's page and its host say to each other about pictures. No imports: both
// bundles take this file.

export const maxTexturesPerRequest = 16;

export interface PictureRequest {
	texture: string;
	// The token of the copy the page holds, when it has one.
	have?: string;
}

export interface Picture {
	uri: string;
	width: number;
	height: number;
	path: string;
}

export interface PictureAnswer {
	texture: string;
	token: string;
	// null for a texture that cannot be shown, left out when the page's copy is still current.
	picture?: Picture | null;
}
