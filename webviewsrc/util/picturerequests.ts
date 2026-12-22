// The order and pace in which a page with a long list asks its host for pictures: elements on screen
// first, then those near it, with a bounded number of requests out at once. An element that leaves the
// viewport's surroundings before its turn is not asked about until it comes back.

const maxOpenRequests = 2;

// `send` posts one request about some of the wanted elements, taken from the front of the list, and
// says whether there was anything to ask.
export function pictureRequests(send: (id: string, wanted: HTMLElement[]) => boolean) {
	const nearViewport = new Set<HTMLElement>();
	// Outlives a new list, so the bound holds across it. Ids are unlike those of an earlier page, whose
	// late answers can still arrive.
	const openRequests = new Map<string, number>();
	const pageId = Math.random().toString(36).slice(2);
	let requestCount = 0;
	let generation = 0;
	let observer: IntersectionObserver | undefined;
	let timer: number | undefined;

	function wanted(): HTMLElement[] {
		const onScreen: HTMLElement[] = [];
		const near: HTMLElement[] = [];
		for (const element of nearViewport) {
			const { top, bottom } = element.getBoundingClientRect();
			(bottom > 0 && top < window.innerHeight ? onScreen : near).push(element);
		}
		return onScreen.concat(near);
	}

	function request(): void {
		timer = undefined;
		while (openRequests.size < maxOpenRequests) {
			const id = `${pageId}:${requestCount++}`;
			if (!send(id, wanted())) {
				return;
			}
			openRequests.set(id, generation);
		}
	}

	// Held back a moment, so that elements only passed on the way are never asked about.
	function schedule(): void {
		if (timer === undefined) {
			timer = window.setTimeout(request, 30);
		}
	}

	return {
		// For a change the observer does not report.
		schedule,
		// Takes up a new list. Requests still out keep their places until they are answered.
		watch(elements: Iterable<HTMLElement>): void {
			generation++;
			nearViewport.clear();
			observer?.disconnect();
			observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(entries => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						nearViewport.add(entry.target as HTMLElement);
					} else {
						nearViewport.delete(entry.target as HTMLElement);
					}
				}
				schedule();
			}, { rootMargin: "400px" });
			for (const element of elements) {
				if (observer) {
					observer.observe(element);
				} else {
					nearViewport.add(element);
				}
			}
			schedule();
		},
		// Applies an answer about the current list, then asks for more. An answer about an earlier list
		// only frees its place, and one to an earlier page does nothing.
		answered(id: string, apply: () => void): void {
			const askedIn = openRequests.get(id);
			if (askedIn === undefined) {
				return;
			}
			openRequests.delete(id);
			if (askedIn === generation) {
				apply();
			}
			request();
		},
	};
}
