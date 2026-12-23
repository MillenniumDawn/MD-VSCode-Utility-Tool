// What the character preview's page and its host say to each other about portraits. No imports:
// both bundles take this file.

export const maxPortraitsPerRequest = 16;

export interface PortraitAnswer {
	key: string;
	// null for a portrait that cannot be shown.
	uri: string | null;
}
