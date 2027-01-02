import { describe, expect, it } from 'vitest';
import { bounds, distance, overlaps, type Point } from './geometry';
import { placeLabels } from './labels';
import { routeLinks, routingNode } from './routeLinks';

const sizes = new Map([['oui', { w: 22, h: 16 }], ['non', { w: 26, h: 16 }]]);
const line = (a: Point, b: Point, label?: string) =>
    ({ from: 'gateway', to: 'target', label, points: [a, b], bounds: bounds([a, b]) });

describe('branch labels', () => {
    it.each(['curves', 'lanes', 'straight'] as const)('places both words near the fork in %s', style => {
        const nodes = [
            routingNode('gateway', { x: 40, y: 180, w: 160, h: 100 }, 'diamond'),
            routingNode('up', { x: 460, y: 40, w: 130, h: 70 }, 'rect'),
            routingNode('down', { x: 460, y: 350, w: 130, h: 70 }, 'rect'),
        ];
        const links = routeLinks(nodes, [
            { from: 'gateway', to: 'up', label: 'oui' }, { from: 'gateway', to: 'down', label: 'non' },
        ], style);
        const labels = placeLabels(links, nodes, sizes);
        expect(labels.map(label => label.text)).toEqual(['oui', 'non']);
        expect(overlaps(labels[0].bounds, labels[1].bounds)).toBe(false);
        labels.forEach((label, i) => {
            expect(distance(label.origin, links[i].points[0])).toBeLessThan(80);
            expect(overlaps(label.bounds, nodes[0].glyph)).toBe(false);
        });
        if (style !== 'lanes') {
            expect(labels[0].angle).toBeLessThan(0);
            expect(labels[1].angle).toBeGreaterThan(0);
        }
    });

    it('keeps leftward and almost vertical arrows readable in either direction', () => {
        const source = { x: 320, y: 220 };
        const angle = (x: number, y: number) => placeLabels([line(source, { x, y }, 'oui')], [], sizes)[0].angle;
        expect(angle(120, 20)).toBeCloseTo(45);
        expect(angle(120, 420)).toBeCloseTo(-45);
        expect(angle(320, 20)).toBe(-90);
        expect(angle(321, 420)).toBe(-90);
    });

    it('switches sides for a card or an unlabelled link and moves past a blocked departure', () => {
        const branch = line({ x: 50, y: 100 }, { x: 400, y: 100 }, 'oui');
        const card = routingNode('card', { x: 40, y: 40, w: 65, h: 55 }, 'rect');
        const nearby = line({ x: 50, y: 112 }, { x: 360, y: 112 });
        expect(placeLabels([branch], [card], sizes)[0].origin.y).toBeGreaterThan(100);
        const [above] = placeLabels([branch, nearby], [], sizes);
        expect(above.origin.y).toBeLessThan(100);
        const [moved] = placeLabels([branch, nearby], [card], sizes);
        expect(moved.bounds.x).toBeGreaterThan(105);
        expect(moved.origin.y).toBeLessThan(100);
    });

    it('reserves space for previous labels, including on very short links', () => {
        const short = line({ x: 50, y: 100 }, { x: 59, y: 100 }, 'oui');
        const [a, b] = placeLabels([short, { ...short, to: 'other', label: 'non' }], [], sizes);
        expect(overlaps(a.bounds, b.bounds)).toBe(false);
        expect(a.origin.x).toBe(54.5);
    });
});
