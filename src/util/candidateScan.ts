import { CancellationLike, throwIfCancelled } from "./common";
import { indexParseQueue } from "./indexBuild";

interface CandidateScanOptions {
	/** Polled by the queue before each item and again before a batch is handed to `onLoaded`. */
	token?: CancellationLike;
	batchSize?: number;
}

/**
 * Walks `candidates` in order until nothing in `unresolved` is left, loading a batch at a time
 * through the shared index parse queue rather than one file per round-trip. `onLoaded` is called
 * in candidate order, so the first file to define a name still wins the way it did when the scan
 * was serial, and `onLoaded` is where the caller removes the names it has accounted for. A batch
 * whose `load` throws is skipped for that candidate; the scan goes on with the rest, unless
 * `token` was cancelled, which rejects with a `CancelledError` and calls `onLoaded` no more.
 *
 * Never call this from inside an `indexParseQueue.map` callback: holding a slot of the queue while
 * waiting for one is a deadlock as soon as enough callbacks do it at once.
 */
export async function scanCandidatesUntilResolved<T>(
	candidates: readonly string[],
	unresolved: ReadonlySet<string>,
	load: (candidate: string) => Promise<T>,
	onLoaded: (candidate: string, value: T) => void,
	{ token, batchSize = 16 }: CandidateScanOptions = {},
): Promise<void> {
	const effectiveBatchSize = Math.max(1, batchSize);
	for (
		let start = 0;
		start < candidates.length && unresolved.size > 0;
		start += effectiveBatchSize
	) {
		const batch = candidates.slice(start, start + effectiveBatchSize);
		const loaded = await indexParseQueue.map(
			batch,
			async (candidate) => {
				try {
					return { ok: true as const, value: await load(candidate) };
				} catch {
					return { ok: false as const };
				}
			},
			{ token },
		);
		// A load that failed because the scan was cancelled came back as a miss; this is where it surfaces.
		throwIfCancelled(token);
		for (let i = 0; i < batch.length; i++) {
			const result = loaded[i];
			if (result?.ok) {
				onLoaded(batch[i]!, result.value);
			}
		}
	}
}
