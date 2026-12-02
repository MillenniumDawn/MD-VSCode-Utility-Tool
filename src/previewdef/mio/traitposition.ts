import type { NumberPosition } from '../../util/common';
import type { MioTrait } from './schema';

// A repeated trait contributes no offset. Each caller determines the start of a cycle by its traversal order.
export function resolveTraitPosition(
    trait: MioTrait | undefined,
    traits: Record<string, MioTrait>,
    positions: Record<string, NumberPosition>,
    stack = new Set<string>(),
): NumberPosition {
    if (trait === undefined || stack.has(trait.id)) {
        return { x: 0, y: 0 };
    }
    const cached = positions[trait.id];
    if (cached) {
        return cached;
    }
    const position = { x: trait.x, y: trait.y };
    if (trait.relativePositionId !== undefined) {
        stack.add(trait.id);
        const anchor = resolveTraitPosition(traits[trait.relativePositionId], traits, positions, stack);
        stack.delete(trait.id);
        position.x += anchor.x;
        position.y += anchor.y;
    }
    positions[trait.id] = position;
    return position;
}
