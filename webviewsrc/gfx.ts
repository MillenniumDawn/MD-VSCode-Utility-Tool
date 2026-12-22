import {
	setState,
	getState,
	tryRun,
	initCommon,
	subscribeNavigators,
} from "./util/common";
import { onUpdateBody } from "./util/updatebody";
import { vscode } from "./util/vscode";
import { effectiveFrameCount } from "../src/util/image/framecount";
import { maxTexturesPerRequest, Picture, PictureAnswer, PictureRequest } from "../src/previewdef/gfx/protocol";

initCommon();

// A picture is asked for when its card comes near the viewport, and at most this many requests are
// out at once, so the host never has more than that to decode.
const maxOpenRequests = 2;

interface LoadedPicture {
	token: string;
	picture: Picture | null;
	// The one rule that carries the picture's data, however many cards share the texture.
	rule?: HTMLStyleElement;
	className?: string;
}

const loaded = new Map<string, LoadedPicture>();
const cardsByTexture = new Map<string, HTMLElement[]>();
const nearViewport = new Set<HTMLElement>();
// Textures asked about since the list on screen arrived. A new list may follow a change on disk, so
// it asks again, naming the copy it holds.
const asked = new Set<string>();
// Outlives a new list, so the bound holds across edits. Ids are unlike those of an earlier page,
// whose late answers can still arrive.
const openRequests = new Map<string, number>();
const pageId = Math.random().toString(36).slice(2);
let requestCount = 0;
let ruleCount = 0;
let generation = 0;
let observer: IntersectionObserver | undefined;
let requestTimer: number | undefined;

// The cards on screen, then those only near it.
function wantedCards(): HTMLElement[] {
	const onScreen: HTMLElement[] = [];
	const near: HTMLElement[] = [];
	for (const card of nearViewport) {
		const { top, bottom } = card.getBoundingClientRect();
		(bottom > 0 && top < window.innerHeight ? onScreen : near).push(card);
	}
	return onScreen.concat(near);
}

function requestPictures(): void {
	requestTimer = undefined;
	while (openRequests.size < maxOpenRequests) {
		const textures: PictureRequest[] = [];
		for (const card of wantedCards()) {
			if (textures.length === maxTexturesPerRequest) {
				break;
			}
			const texture = card.dataset.texture;
			// The observer reports a card the filter just hid a frame late.
			if (texture === undefined || asked.has(texture) || card.style.display === "none") {
				continue;
			}
			asked.add(texture);
			const have = loaded.get(texture)?.token;
			textures.push(have === undefined ? { texture } : { texture, have });
		}
		if (textures.length === 0) {
			return;
		}
		const id = `${pageId}:${requestCount++}`;
		openRequests.set(id, generation);
		vscode.postMessage({ command: "requestPictures", id, textures });
	}
}

// Held back a moment, so that cards only passed on the way are never asked for.
function scheduleRequests(): void {
	if (requestTimer === undefined) {
		requestTimer = window.setTimeout(requestPictures, 30);
	}
}

function showPicture(card: HTMLElement, entry: LoadedPicture): void {
	const holder = card.querySelector<HTMLElement>(".gfxPicture");
	const caption = card.querySelector("p");
	if (!holder) {
		return;
	}
	const { picture } = entry;
	if (picture) {
		const frames = effectiveFrameCount(Number(card.dataset.frames), picture.width);
		card.title = `${card.id} (${Math.floor(picture.width / frames)}x${picture.height}x${frames})\n${picture.path}`;
		holder.className = `gfxPicture ${entry.className}`;
		holder.replaceChildren();
	} else {
		card.title = `${card.id}\n${document.getElementById("gfx-image-list")?.dataset.missingTitle ?? "Image not found"}`;
		const box = document.createElement("div");
		box.className = "st-missingImageOuter";
		const text = document.createElement("div");
		text.className = "st-missingImageInner";
		text.textContent = "MISSING";
		box.append(text);
		holder.className = "gfxPicture";
		holder.replaceChildren(box);
	}
	if (caption) {
		caption.style.maxWidth = `${Math.max(picture?.width || 100, 120)}px`;
	}
}

function storePicture(texture: string, token: string, picture: Picture | null): LoadedPicture {
	const previous = loaded.get(texture);
	const entry: LoadedPicture = { token, picture, rule: previous?.rule, className: previous?.className };
	if (picture) {
		entry.className ??= `gfx-texture-${ruleCount++}`;
		if (!entry.rule) {
			entry.rule = document.createElement("style");
			document.head.appendChild(entry.rule);
		}
		const size = `${picture.width}px ${picture.height}px`;
		entry.rule.textContent = `.${entry.className} { display: inline-block; width: ${picture.width}px; height: ${picture.height}px; background-image: url(${picture.uri}); background-size: ${size}; }`;
	} else {
		entry.rule?.remove();
		entry.rule = undefined;
	}
	loaded.set(texture, entry);
	return entry;
}

function onPictures(id: string, pictures: PictureAnswer[]): void {
	const requestGeneration = openRequests.get(id);
	if (requestGeneration === undefined) {
		return;
	}
	openRequests.delete(id);
	if (requestGeneration === generation) {
		for (const { texture, token, picture } of pictures) {
			if (picture === undefined) {
				continue;
			}
			const entry = storePicture(texture, token, picture);
			for (const card of cardsByTexture.get(texture) ?? []) {
				showPicture(card, entry);
			}
		}
	}
	requestPictures();
}

// Takes up the cards now in the list: shows what the page already holds and watches the rest.
function watchCards(): void {
	generation++;
	asked.clear();
	nearViewport.clear();
	cardsByTexture.clear();
	observer?.disconnect();
	observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting) {
				nearViewport.add(entry.target as HTMLElement);
			} else {
				nearViewport.delete(entry.target as HTMLElement);
			}
		}
		scheduleRequests();
	}, { rootMargin: "400px" });

	const cards = Array.from(document.getElementsByClassName("spriteTypePreview")) as HTMLElement[];
	for (const card of cards) {
		const texture = card.dataset.texture;
		if (texture === undefined) {
			continue;
		}
		const sharing = cardsByTexture.get(texture);
		if (sharing) {
			sharing.push(card);
		} else {
			cardsByTexture.set(texture, [card]);
		}
		const entry = loaded.get(texture);
		if (entry) {
			showPicture(card, entry);
		}
		if (observer) {
			observer.observe(card);
		} else {
			nearViewport.add(card);
		}
	}
	for (const [texture, entry] of loaded) {
		if (!cardsByTexture.has(texture)) {
			entry.rule?.remove();
			loaded.delete(texture);
		}
	}
	scheduleRequests();
}

function filterChange(text: string) {
	text = text.toLowerCase();
	const elements = document.getElementsByClassName("spriteTypePreview");
	setState({ filter: text });

	for (let i = 0; i < elements.length; i++) {
		const element = elements[i] as HTMLDivElement;
		element.style.display =
			text.length === 0 || element.id.toLowerCase().includes(text)
				? "inline-block"
				: "none";
	}
}

// In-place update pushed by UpdateablePreviewBase when the .gfx file or a picture changed: swap only
// the sprite list markup, so the filter bar, scroll and the filter input's listeners survive. The
// fresh nodes need their .navigator click handlers re-bound, the current filter re-applied and their
// pictures put back.
onUpdateBody<[HTMLElement]>({ contentIds: ["gfx-image-list"], styleId: "gfx-server-styles" }, (data, [list]) => {
	if (typeof data.contentHtml === "string") {
		list.innerHTML = data.contentHtml;
		subscribeNavigators();
		filterChange(getState().filter || "");
		watchCards();
	}
});

window.addEventListener(
	"message",
	tryRun(function (event: MessageEvent) {
		const message = event.data;
		if (message?.type === "pictures") {
			onPictures(String(message.id), message.pictures ?? []);
		}
	}),
);

window.addEventListener(
	"load",
	tryRun(function () {
		const filter = getState().filter || "";
		const element = document.getElementById("filter") as HTMLInputElement;
		element.value = filter;
		filterChange(filter);
		watchCards();

		const changeFunc = function (this: HTMLInputElement) {
			filterChange(this.value);
			// Without an observer nothing else says the list shown has moved.
			scheduleRequests();
		};

		element.addEventListener("input", changeFunc);
		element.addEventListener("change", changeFunc);
	}),
);
