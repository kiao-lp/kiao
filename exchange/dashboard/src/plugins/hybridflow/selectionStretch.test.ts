import { describe, expect, it } from 'vitest';
import { selectionBounds, stretchSelection, type StretchCard, type StretchHandle } from './selectionStretch';

const cards: StretchCard[] = [
    { id: 'a', revision: 4, x: 10, y: 10, w: 100, h: 80 },
    { id: 'b', revision: 2, x: 130, y: 0, w: 160, h: 100 },
    { id: 'c', revision: 1, x: 310, y: 90, w: 100, h: 80 },
];
function stretch(handle: StretchHandle, dx: number, dy: number) {
    const spots = stretchSelection(cards, handle, dx, dy);
    return cards.map(c => ({ ...c, ...spots.get(c.id) }));
}

describe('stretching card centres', () => {
    it('moves unequal cards in proportion, keeping the opposite edge fixed', () => {
        const placed = stretch('e', 150, 999);
        expect(placed.map(c => c.x)).toEqual([10, 205, 460]);
        expect(placed.map(c => c.y)).toEqual([10, 0, 90]);
        expect(selectionBounds(placed)).toEqual({ x: 10, y: 0, w: 550, h: 170 });
    });

    it('anchors the opposite corner and clamps the entire gesture at the canvas origin', () => {
        const placed = stretch('nw', -200, -300);
        expect(selectionBounds(placed)).toEqual({ x: 0, y: 0, w: 410, h: 170 });
        expect(placed[0].y + placed[0].h / 2).toBe(placed[1].y + placed[1].h / 2);
        expect(placed[2].x + placed[2].w).toBe(410);
    });

    it('retains centre order and dimensions when the pointer crosses the anchor', () => {
        const placed = stretch('se', -1000, -1000);
        const centres = placed.map(c => c.x + c.w / 2);
        expect(centres[1]).toBeGreaterThan(centres[0]);
        expect(centres[2]).toBeGreaterThan(centres[1]);
        expect(placed.map(c => [c.w, c.h])).toEqual(cards.map(c => [c.w, c.h]));
        expect(placed[0].y + placed[0].h / 2).toBe(placed[1].y + placed[1].h / 2);
    });
});
