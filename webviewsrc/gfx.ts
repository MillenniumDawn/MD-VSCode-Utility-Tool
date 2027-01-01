import {
	setState,
	getState,
	tryRun,
	initCommon,
	subscribeNavigators,
} from "./util/common";
import { pictureRequests } from "./util/picturerequests";
import { onUpdateBody } from "./util/updatebody";
import { vscode } from "./util/vscode";
import { effectiveFrameCount } from "../src/util/image/framecount";
import { maxTexturesPerRequest, Picture, PictureAnswer, PictureRequest } from "../src/previewdef/gfx/protocol";

initCommon();

interface LoadedPicture {
	token: string;
	picture: Picture | null;
	// The one rule that carries the picture's data, however many cards share the texture.
	rule?: HTMLStyleElement;
	className?: string;
}

const loaded = new Map<string, LoadedPicture>();
const cardsByTexture = new Map<string, HTMLElement[]>();
// Textures asked about since the list on screen arrived. A new list may follow a change on disk, so
// it asks again, naming the copy it holds.
const asked = new Set<string>();
let ruleCount = 0;

const requests = pictureRequests((id, cards) => {
	const textures: PictureRequest[] = [];
	for (const card of cards) {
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
		return false;
	}
	vscode.postMessage({ command: "requestPictures", id, textures });
	return true;
});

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

function onPictures(pictures: PictureAnswer[]): void {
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

// Takes up the cards now in the list: shows what the page already holds and watches the rest.
function watchCards(): void {
	asked.clear();
	cardsByTexture.clear();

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
	}
	for (const [texture, entry] of loaded) {
		if (!cardsByTexture.has(texture)) {
			entry.rule?.remove();
			loaded.delete(texture);
		}
	}
	requests.watch(cards);
}

function filterChange(filter: string) {
	const text = filter.toLowerCase();
	const elements = document.getElementsByClassName("spriteTypePreview");
	setState({ filter });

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
			requests.answered(String(message.id), () => onPictures(message.pictures ?? []));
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
			requests.schedule();
		};

		element.addEventListener("input", changeFunc);
		element.addEventListener("change", changeFunc);
	}),
);
