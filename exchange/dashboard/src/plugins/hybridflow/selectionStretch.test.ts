import { describe, expect, it } from 'vitest';
import { selectionBounds, stretchSelection, type StretchCard, type StretchHandle } from './selectionStretch';

const cards: StretchCard[] = [
    { id: 'a', revision: 4, x: 10, y: 10, w: 100, h: 80 },
    { id: 'b', revision: 2, x: 130, y: 0, w: 160, h: 100 },
    { id: 'c', revision: 1, x: 310, y: 90, w: 100, h: 80 },
];
function stretch(handle: StretchHandle, dx: number, dy: number, selection = cards) {
    const spots = stretchSelection(selection, handle, dx, dy);
    return selection.map(c => ({ ...c, ...spots.get(c.id) }));
}

describe('stretching card centres', () => {
    it('leaves an empty selection without a frame', () => {
        expect(selectionBounds(stretch('se', 100, 100, []))).toBeNull();
    });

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

    it('shrinks the gaps between rows and columns despite one-pixel offsets within them', () => {
        const grid = [
            { x: 410, y: 21 }, { x: 10, y: 20 },
            { x: 11, y: 320 }, { x: 410, y: 320 },
        ].map((spot, i) => ({ ...spot, id: String(i), revision: 1, w: 160, h: 80 }));
        const narrower = stretch('e', -100, 50, grid);
        expect(narrower.map(c => [c.x, c.y])).toEqual([[310, 21], [10, 20], [11, 320], [310, 320]]);
        const shorter = stretch('n', 50, 80, grid);
        expect(shorter.map(c => [c.x, c.y])).toEqual([[410, 101], [10, 100], [11, 320], [410, 320]]);
        expect(selectionBounds(stretch('sw', 100, -80, grid))).toEqual({ x: 110, y: 20, w: 460, h: 300 });
    });

    it('preserves half-pixel centre offsets when cards have odd and even dimensions', () => {
        const mixed = [
            cards[0],
            { ...cards[1], x: 10, w: 101 },
            cards[2],
        ];
        expect(stretch('w', 120, 0, mixed).map(c => c.x)).toEqual([130, 130, 310]);
    });

    it('scales every offset about the moving centre even when nearby cards round to the same pixel', () => {
        const selection = [10, 11, 12, 13, 14, 210, 410].map((x, i) => ({
            ...cards[0], id: String(i), x, y: i * 100,
        }));
        expect(stretch('e', -300, 0, selection).map(c => c.x)).toEqual([10, 10, 11, 11, 11, 60, 110]);
        expect(stretch('w', 300, 0, selection).map(c => c.x)).toEqual([310, 310, 311, 311, 311, 360, 410]);
    });

    it('keeps close centres in order after rounding mixed widths', () => {
        const selection = [0, 14, 14, 400].map((x, i) => ({
            ...cards[0], id: String(i), x, y: i * 100, w: i === 2 ? 161 : 160,
        }));
        const placed = stretch('e', -300, 0, selection);
        expect(placed[1].x + placed[1].w / 2).toBeLessThan(placed[2].x + placed[2].w / 2);
        expect(selectionBounds(placed)?.w).toBe(260);
    });

    it('keeps a single aligned column in place while reducing the row spacing', () => {
        const column = [cards[0], { ...cards[2], x: cards[0].x }];
        expect(stretch('se', 100, -20, column).map(c => [c.x, c.y])).toEqual([[10, 10], [10, 70]]);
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
