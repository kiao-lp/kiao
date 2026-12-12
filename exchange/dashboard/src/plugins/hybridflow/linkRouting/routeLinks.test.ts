import { describe, expect, it } from 'vitest';
import { ARROW_HEADROOM, arrowEndsBetween } from '../boardSpots';
import { routeLinks, routingNode } from './routeLinks';

const card = (id: string, x: number, y: number, w = 100, h = 70) =>
    routingNode(id, { x, y, w, h }, 'rect');
const edge = { from: 'source', to: 'target' };

describe('successor link geometry', () => {
    it.each(['curves', 'lanes'] as const)('keeps a slightly offset column vertical in %s', style => {
        const nodes = [card('source', 28, 40), card('target', 40, 240)];
        const [link] = routeLinks(nodes, [edge], style);
        expect(link.d).toBe('M 84 110 L 84 238');
    });

    it('leaves a vertical event below the text under its glyph', () => {
        const event = routingNode('source', { x: 30, y: 30, w: 160, h: 111 }, 'event', {
            glyph: { x: -27, y: 4, w: 54, h: 54 },
            label: { x: -46, y: 72, w: 92, h: 18 },
            controls: [],
        });
        const [link] = routeLinks([event, card('target', 60, 260)], [edge], 'curves');
        expect(link.d).toBe('M 110 122 L 110 258');
    });

    it('uses the original intersections and headroom for a straight link', () => {
        const a = card('source', 20, 30);
        const b = routingNode('target', { x: 330, y: 180, w: 160, h: 100 }, 'diamond');
        const ends = arrowEndsBetween(a.box, a.shape, b.box, b.shape, ARROW_HEADROOM)!;
        expect(routeLinks([a, b], [edge], 'straight')[0].d)
            .toBe(`M ${ends.x1} ${ends.y1} L ${ends.x2} ${ends.y2}`);
        expect(routeLinks([a], [edge], 'curves')).toEqual([]);
    });

    it('uses a cubic for the open diagonal and rounded corners for its orthogonal alternative', () => {
        const nodes = [card('source', 35, 40, 180, 80), card('target', 460, 230, 180, 80)];
        expect(routeLinks(nodes, [edge], 'curves')[0].d).toContain(' C ');
        const lanes = routeLinks(nodes, [edge], 'lanes')[0].d;
        expect(lanes).toContain(' Q ');
        expect(lanes).not.toContain(' C ');
    });

    it.each(['curves', 'lanes'] as const)('sends a returning successor around a third card in %s', style => {
        const nodes = [card('source', 450, 130), card('middle', 215, 90, 125, 150), card('target', 25, 130)];
        const [link] = routeLinks(nodes, [edge], style);
        const straight = routeLinks(nodes, [edge], 'straight')[0];
        expect(straight.bounds.h).toBe(0);
        expect(link.bounds.y < 90 || link.bounds.y + link.bounds.h > 240).toBe(true);
        expect(link.d).toMatch(/ [CQ] /);
    });

    it('keeps the branches in spatial order regardless of input order', () => {
        const nodes = [card('source', 40, 150), card('top', 420, 30), card('mid', 420, 150), card('bottom', 420, 270)];
        const links = ['bottom', 'top', 'mid'].map(to => ({ from: 'source', to }));
        const ports = Object.fromEntries(routeLinks(nodes, links, 'curves').map(link => [link.to, Number(link.d.split(' ')[2])]));
        expect(ports.top).toBeLessThan(ports.mid);
        expect(ports.mid).toBeLessThan(ports.bottom);
        expect(routeLinks(nodes, links.toReversed(), 'curves').reverse()).toEqual(routeLinks(nodes, links, 'curves'));
    });

    it('places opposite directions on separate portions of the same two faces', () => {
        const nodes = [card('source', 40, 150), card('target', 420, 150)];
        const routes = routeLinks(nodes, [edge, { from: 'target', to: 'source' }], 'curves');
        expect(routes[0].bounds.y).not.toBe(routes[1].bounds.y);
    });
});
