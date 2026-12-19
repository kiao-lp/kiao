import type { CardBox } from './boardSpots';
import type { FlowNodeSpot } from './flowNodeSpot';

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

// An affine transform of the centres preserves alignments. With unequal sizes, the card
// touching an outer edge can change during a stretch. Fit the envelope before anchoring it.
function stretchAxis(starts: number[], sizes: number[], direction: number, delta: number): number[] {
    if (!direction || !delta) return starts;
    const near = Math.min(...starts);
    const far = Math.max(...starts.map((p, i) => p + sizes[i]));
    const desiredSpan = far - near + direction * delta;
    const span = Math.max(Math.max(...sizes), direction < 0 ? Math.min(far, desiredSpan) : desiredSpan);
    if (span === far - near) return starts;
    const centres = starts.map((p, i) => p - near + sizes[i] / 2);
    const ordered = [...new Set(centres)].sort((a, b) => a - b);
    if (ordered.length < 2) return starts;

    const edges = (scale: number) => {
        let low = Infinity, high = -Infinity;
        centres.forEach((c, i) => {
            low = Math.min(low, c * scale - sizes[i] / 2);
            high = Math.max(high, c * scale + sizes[i] / 2);
        });
        return { low, high };
    };
    // Keep distinct centres ordered even after rounding the stored positions to pixels.
    const minDistance = Math.min(...ordered.slice(1).map((c, i) => c - ordered[i]));
    let lower = Math.min(1, 1 / minDistance);
    let upper = span / (ordered[ordered.length - 1] - ordered[0]);
    for (let i = 0; i < 48; i++) {
        const scale = (lower + upper) / 2;
        const { low, high } = edges(scale);
        if (high - low <= span) lower = scale;
        else upper = scale;
    }
    const { low, high } = edges(lower);
    const shift = direction < 0 ? far - high : near - low;
    return centres.map((c, i) => Math.max(0, Math.round(shift + c * lower - sizes[i] / 2)));
}

export function stretchSelection(cards: StretchCard[], handle: StretchHandle, dx: number, dy: number) {
    const horizontal = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
    const vertical = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
    const x = stretchAxis(cards.map(c => c.x), cards.map(c => c.w), horizontal, dx);
    const y = stretchAxis(cards.map(c => c.y), cards.map(c => c.h), vertical, dy);
    return new Map<string, FlowNodeSpot>(cards.map((c, i) => [c.id, { x: x[i], y: y[i] }]));
}
