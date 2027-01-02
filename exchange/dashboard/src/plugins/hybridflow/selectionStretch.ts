import { type CardBox, type FlowNodeSpot } from '@kiao-dashboard-kit/board-drawing';

export const stretchHandles = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
export type StretchHandle = typeof stretchHandles[number];
export interface StretchCard extends CardBox { id: string; revision: number }

export function selectionBounds(boxes: CardBox[]): CardBox | null {
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map(b => b.x));
    const y = Math.min(...boxes.map(b => b.y));
    return {
        x, y,
        w: Math.max(...boxes.map(b => b.x + b.w)) - x,
        h: Math.max(...boxes.map(b => b.y + b.h)) - y,
    };
}

// With unequal sizes the outermost cards can change. Fit the projected edges
// and measure the resulting offsets from the middle of their envelope.
function fitUnequalCards(offsets: number[], sizes: number[], span: number, spread: number) {
    const order = offsets.map((_, i) => i).sort((a, b) => offsets[a] - offsets[b]);
    const positions = new Array<number>(offsets.length);
    const project = (scale: number) => {
        let low = Infinity, high = -Infinity, previous = -Infinity, previousSize = 0;
        for (const i of order) {
            // Even and odd dimensions place centres half a pixel apart at minimum.
            // Allow centres on the same pixel grid to coincide without crossing.
            const gap = sizes[i] % 2 === previousSize % 2 ? 0 : 0.5;
            const point = Math.max(offsets[i] * scale, previous + gap);
            positions[i] = point - sizes[i] / 2;
            previous = point;
            previousSize = sizes[i];
            low = Math.min(low, positions[i]);
            high = Math.max(high, positions[i] + sizes[i]);
        }
        return { low, high };
    };
    let lower = 0, upper = span / spread;
    for (let i = 0; i < 48; i++) {
        const scale = (lower + upper) / 2;
        const { low, high } = project(scale);
        if (high - low <= span) lower = scale;
        else upper = scale;
    }
    const { low, high } = project(lower);
    return { positions, middle: (low + high) / 2, span: high - low };
}

function stretchAxis(starts: number[], sizes: number[], direction: number, delta: number): number[] {
    if (!direction || !delta || starts.length < 2) return starts;
    const near = Math.min(...starts);
    const far = Math.max(...starts.map((p, i) => p + sizes[i]));
    const original = far - near;
    const desired = original + direction * delta;
    const span = Math.max(Math.max(...sizes), direction < 0 ? Math.min(far, desired) : desired);
    if (span === original) return starts;

    // The centre follows half the handle's travel, leaving the opposite edge fixed.
    const centre = (near + far) / 2;
    const offsets = starts.map((p, i) => p + sizes[i] / 2 - centre);
    const spread = Math.max(...offsets) - Math.min(...offsets);
    if (!spread) return starts;

    if (sizes.every(size => size === sizes[0])) {
        const scale = (span - sizes[0]) / spread;
        const target = centre + direction * (span - original) / 2;
        return offsets.map(offset => Math.round(target + offset * scale - sizes[0] / 2));
    }
    const fit = fitUnequalCards(offsets, sizes, span, spread);
    const target = centre + direction * (fit.span - original) / 2;
    return fit.positions.map(p => Math.round(target + p - fit.middle));
}

export function stretchSelection(cards: StretchCard[], handle: StretchHandle, dx: number, dy: number) {
    const horizontal = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
    const vertical = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
    const x = stretchAxis(cards.map(c => c.x), cards.map(c => c.w), horizontal, dx);
    const y = stretchAxis(cards.map(c => c.y), cards.map(c => c.h), vertical, dy);
    return new Map<string, FlowNodeSpot>(cards.map((c, i) => [c.id, { x: x[i], y: y[i] }]));
}
