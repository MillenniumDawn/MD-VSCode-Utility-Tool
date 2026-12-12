interface BridgeStep {
	to: string;
	skipped?: readonly string[];
}

interface BridgeEdge extends BridgeStep {
	from: string;
	structural?: boolean;
}

interface ParentHop {
	from: string;
	skipped: readonly string[];
}

function skippedOnPath(target: string, parent: ReadonlyMap<string, ParentHop | undefined>): string[] {
	const skipped: string[] = [];
	// Walk both the path and each hop's earlier skips backwards, then reverse just once.
	for (let hop = parent.get(target); hop; hop = parent.get(hop.from)) {
		for (let i = hop.skipped.length - 1; i >= 0; i--) {
			skipped.push(hop.skipped[i]!);
		}
		skipped.push(hop.from);
	}
	return skipped.reverse();
}

export function bridgeOverRemoved<E extends BridgeEdge>(
	edges: readonly E[],
	isRemoved: (id: string) => boolean,
	adjacency: ReadonlyMap<string, readonly BridgeStep[]>,
): E[] {
	const cache = new Map<string, { to: string; skipped: string[] }[]>();
	function bridgesFrom(start: string): { to: string; skipped: string[] }[] {
		const cached = cache.get(start);
		if (cached) {
			return cached;
		}
		const bridges: { to: string; skipped: string[] }[] = [];
		const parent = new Map<string, ParentHop | undefined>([[start, undefined]]);
		const queue = [start];
		for (let i = 0; i < queue.length; i++) {
			const current = queue[i]!;
			for (const next of adjacency.get(current) ?? []) {
				if (parent.has(next.to)) {
					continue;
				}
				parent.set(next.to, { from: current, skipped: next.skipped ?? [] });
				if (isRemoved(next.to)) {
					queue.push(next.to);
				} else {
					bridges.push({ to: next.to, skipped: skippedOnPath(next.to, parent) });
				}
			}
		}
		cache.set(start, bridges);
		return bridges;
	}
	return edges.flatMap(edge => edge.structural || !isRemoved(edge.to)
		? [edge]
		: bridgesFrom(edge.to).map(bridge => ({ ...edge, to: bridge.to, skipped: [...(edge.skipped ?? []), ...bridge.skipped] })));
}

export function skippedBySource(
	edges: readonly BridgeEdge[],
	owners: ReadonlyMap<string, readonly string[]> = new Map(),
): Map<string, string[]> {
	const bySource = new Map<string, Set<string>>();
	for (const edge of edges) {
		if (!edge.skipped?.length) {
			continue;
		}
		for (const from of owners.get(edge.from) ?? [edge.from]) {
			const ids = bySource.get(from) ?? new Set<string>();
			for (const id of edge.skipped) {
				ids.add(id);
			}
			bySource.set(from, ids);
		}
	}
	return new Map([...bySource].map(([from, ids]) => [from, [...ids]]));
}
