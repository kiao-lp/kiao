import { describe, expect, it } from 'vitest';
import { COLUMN_GAP, type CardBox } from '../boardSpots';
import { bounds, crossesBox, distanceToSegment, type Point } from './geometry';
import { routeLinks, routingNode, type Stroke } from './routeLinks';
import { routeSchemaLinks } from './schemaLinks';

const card = (id: string, x: number, y: number, w = 160, h = 80) => routingNode(id, { x, y, w, h }, 'rect');
const edge = { from: 'source', to: 'target', schemaId: 'schema' };
const line = (points: Point[]) => ({ ...edge, points, bounds: bounds(points) });
const crosses = (stroke: Stroke, box: CardBox) =>
    stroke.points.some((b, i, points) => i > 0 && crossesBox(points[i - 1], b, box));
const touches = (stroke: Stroke, p: Point) =>
    stroke.points.some((b, i, points) => i > 0 && distanceToSegment(p, points[i - 1], b) < 0.01);

describe('output schema links', () => {
    it.each(['curves', 'lanes', 'straight'] as const)('joins the drawn arrow in %s and follows its shape setting', style => {
        const schema = card('schema', 35, 390);
        const nodes = [schema, card('source', 80, 60), card('target', 540, 260)];
        const arrows = routeLinks(nodes, [edge], style);
        const [link] = routeSchemaLinks(nodes, arrows, style);
        expect(touches(arrows[0], link.points.at(-1)!)).toBe(true);
        expect(crosses(link, schema.box)).toBe(false);
        expect(link.d).toMatch(style === 'straight' ? /^M [^LCQ]+ L [^LCQ]+$/ : style === 'curves' ? / C / : / Q /);
        expect(routeSchemaLinks(nodes.slice(1), arrows, style)).toEqual([]);
    });

    it.each(['curves', 'lanes'] as const)('follows an arrow around an intervening card in %s', style => {
        const obstacle = card('middle', 345, 300, 120, 150);
        const nodes = [card('schema', 330, 12), card('source', 80, 325), obstacle, card('target', 585, 325)];
        const arrows = routeLinks(nodes, [edge], style);
        const [link] = routeSchemaLinks(nodes, arrows, style);
        const junction = link.points.at(-1)!;
        expect(touches(arrows[0], junction)).toBe(true);
        expect(junction.y).toBeLessThan(obstacle.box.y);
        expect(crosses(link, obstacle.box)).toBe(false);
    });

    it('leaves space for the arrowhead in the default gap between cards', () => {
        const nodes = [card('schema', 120, 20), card('source', 20, 220), card('target', 180 + COLUMN_GAP, 220)];
        const [arrow] = routeLinks(nodes, [edge], 'lanes');
        const [link] = routeSchemaLinks(nodes, [arrow], 'lanes');
        expect(touches(arrow, link.points.at(-1)!)).toBe(true);
        expect(arrow.points.at(-1)!.x - link.points.at(-1)!.x).toBeGreaterThan(11);
        expect(link.bounds.w).toBe(0);
    });

    it.each(['curves', 'lanes'] as const)('routes around cards and reserved text in %s', style => {
        const obstacle = card('middle', 240, 210, 265, 120);
        const nodes = [card('schema', 300, 10), obstacle, card('source', 80, 440), card('target', 540, 440)];
        const arrows = routeLinks(nodes, [edge], style);
        const header = { x: 150, y: 170, w: 120, h: 32 };
        const [link] = routeSchemaLinks(nodes, arrows, style, [header]);
        expect(link.d).toMatch(/ [CQ] /);
        for (const box of [...nodes.map(n => n.box), header]) expect(crosses(link, box)).toBe(false);
    });

    it.each(['curves', 'lanes', 'straight'] as const)('moves the junction to avoid running along another stroke in %s', style => {
        const nodes = [card('schema', 310, 30)];
        const arrow = line([{ x: 200, y: 400 }, { x: 580, y: 400 }]);
        const other = { ...line([{ x: 390, y: 130 }, { x: 390, y: 300 }]), schemaId: undefined };
        const [alone] = routeSchemaLinks(nodes, [arrow], style);
        const [moved] = routeSchemaLinks(nodes, [arrow, other], style);
        expect(alone.points.at(-1)).toEqual({ x: 390, y: 400 });
        expect(crosses(moved, { x: 385, y: 130, w: 10, h: 170 })).toBe(false);
        expect(touches(arrow, moved.points.at(-1)!)).toBe(true);
    });

    it.each(['curves', 'lanes'] as const)('fans out from one schema in spatial order in %s', style => {
        const nodes = [card('schema', 310, 30)];
        const arrows = [600, 200, 400].map(x => ({
            ...line([{ x: x - 10, y: 320 }, { x: x + 10, y: 320 }]), from: String(x),
        }));
        const links = routeSchemaLinks(nodes, arrows, style);
        expect(links).toEqual(routeSchemaLinks(nodes, arrows.toReversed(), style));
        const starts = links.map(link => link.points[0].x);
        expect(starts[0]).toBeLessThan(starts[1]);
        expect(starts[1]).toBeLessThan(starts[2]);
        for (const link of links) expect(link.points.at(-1)).toEqual({ x: Number(link.from), y: 320 });
    });

    it.each(['curves', 'lanes'] as const)('separates junctions on stacked arrows in %s', style => {
        const arrows = [490, 640, 790].map(y => ({
            ...line([{ x: 279, y }, { x: 399, y }]), from: String(y),
        }));
        const links = routeSchemaLinks([card('schema', 260, 305)], arrows, style);
        for (let i = 1; i < links.length; i++) {
            expect(links[i].bounds.x).toBeGreaterThan(links[i - 1].bounds.x + links[i - 1].bounds.w);
        }
    });

    it('keeps separate departure ports when a schema has arrows on opposite sides', () => {
        const arrows = [[110, 70], [540, 70], [270, 610]].map(([x, y], i) => ({
            ...line([{ x: x - 60, y }, { x: x + 60, y }]), from: String(i),
        }));
        const [left, right, below] = routeSchemaLinks([card('schema', 260, 305)], arrows, 'curves');
        expect(left.points[0].x).toBeLessThan(right.points[0].x);
        expect(below.points[0].y).toBeGreaterThan(left.points[0].y);
    });
});
