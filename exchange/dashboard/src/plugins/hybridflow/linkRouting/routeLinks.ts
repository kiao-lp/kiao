import { ARROW_HEADROOM, arrowEndsBetween, DIAMOND_HALF, EVENT_RADIUS, shapeAnchor, type CardBox, type SymbolKind } from '../boardSpots';
import type { BoardLinkStyle } from '../boardLinkStyle';
import { bounds, center, crossesBox, crossesEndpoint, distance, grow, overlaps, sides, type Point, type RoutingNode, type SymbolDetails } from './geometry';
import { candidatePorts, fanAt, preferences, type LinkEnd } from './ports';
import { flatten, quickRoutes, rounded, svgPath, type Path, type RoutedStyle } from './paths';
import { CLEARANCE, searchCorridor } from './corridor';

export function routingNode(id: string, box: CardBox, shape: SymbolKind, details?: SymbolDetails): RoutingNode {
    if (shape === 'rect' || shape === 'actor') return { id, box, shape, glyph: box, controls: [] };
    const anchor = shapeAnchor(box, shape);
    const radius = shape === 'diamond' ? DIAMOND_HALF : EVENT_RADIUS;
    const glyph = { x: anchor.x - radius, y: anchor.y - radius, w: 2 * radius, h: 2 * radius };
    // Symbol details are measured from the horizontal centre and the top of the card.
    const place = <T extends CardBox>(r: T): T => ({ ...r, x: anchor.x + r.x, y: box.y + r.y });
    return { id, box, glyph: details ? place(details.glyph) : glyph, shape, label: details?.label && place(details.label), controls: details?.controls.map(place) ?? [] };
}

interface Candidate {
    path: Path;
    points: Point[];
    bounds: CardBox;
    hits: number;
    cost: number;
    detour: boolean;
}

function assess(path: Path, price: number, detour: boolean, from: RoutingNode, to: RoutingNode, nodes: RoutingNode[]): Candidate {
    const poly = flatten(path), box = bounds(poly);
    const nearby = nodes.filter(n => overlaps(box, grow(n.box, 6)));
    const touched = new Set<RoutingNode>();
    let length = 0;
    for (let i = 1; i < poly.length; i++) {
        const a = poly[i - 1], b = poly[i];
        length += distance(a, b);
        for (const node of nearby) {
            if (touched.has(node)) continue;
            const hit = node === from || node === to ? crossesEndpoint(a, b, node) : crossesBox(a, b, node.box, 6);
            if (hit) touched.add(node);
        }
    }
    return { path, points: poly, bounds: box, hits: touched.size + Number(box.x < 2 || box.y < 2),
        cost: length + price + 9 * path.steps.filter(step => step.tag === 'Q').length, detour };
}

const better = (a: Candidate, b: Candidate | undefined) =>
    !b || a.hits < b.hits || (a.hits === b.hits && a.cost < b.cost);

function routeOne(start: LinkEnd, finish: LinkEnd, nodes: RoutingNode[], style: RoutedStyle) {
    const from = start.node, to = finish.node;
    const preference = preferences(start, finish);
    const choices = sides.flatMap(s => sides.map(t => {
        const ports = candidatePorts(start, finish, s, t);
        const price = preference(start, finish, s, true) + preference(finish, start, t, false);
        return { ports, price, minimum: price + distance(ports.a, ports.b) };
    })).sort((a, b) => a.minimum - b.minimum);
    let best: Candidate | undefined;
    for (const { ports, price, minimum } of choices) {
        if (best?.hits === 0 && minimum >= best.cost) break;
        for (const path of quickRoutes(ports, start, finish, style)) {
            const candidate = assess(path, price, ports.s === ports.t, from, to, nodes);
            if (better(candidate, best)) best = candidate;
        }
    }
    if (best?.hits === 0 && !best.detour) return best;

    // Grow the local grid only if the proposed detour reaches another obstacle.
    const area = grow(bounds([from.box, to.box, { x: from.box.x + from.box.w, y: from.box.y + from.box.h },
        { x: to.box.x + to.box.w, y: to.box.y + to.box.h }]), 2 * CLEARANCE);
    const local = new Set(nodes.filter(n => overlaps(area, n.box)));
    for (const { ports, price, minimum } of choices) {
        if (best?.hits === 0 && minimum >= best.cost) break;
        for (;;) {
            const points = searchCorridor(ports, from.box, to.box, Array.from(local, n => n.box));
            if (!points) break;
            const path = rounded(points, style === 'curves' ? 28 : 16);
            const candidate = assess(path, price, false, from, to, nodes);
            if (better(candidate, best)) best = candidate;
            if (!candidate.hits) break;
            const extra = nodes.filter(n => !local.has(n) && overlaps(grow(candidate.bounds, CLEARANCE), n.box));
            if (!extra.length) break;
            extra.forEach(n => local.add(n));
        }
    }
    return best;
}

interface Edge { from: string; to: string }
interface Drawn { d: string; bounds: CardBox; points: Point[] }

export function routeLinks<T extends Edge>(nodes: RoutingNode[], links: T[], style: BoardLinkStyle): (T & Drawn)[] {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const outgoing = new Map<string, LinkEnd[]>(), incoming = new Map<string, LinkEnd[]>();
    const directions = new Set(links.map(e => e.from + '\0' + e.to));
    function endAt(node: RoutingNode, other: RoutingNode, group: Map<string, LinkEnd[]>, reciprocal: number): LinkEnd {
        const end = { node, otherId: other.id, otherCenter: center(other.glyph), reciprocal };
        const ends = group.get(node.id);
        if (ends) ends.push(end);
        else group.set(node.id, [end]);
        return end;
    }
    const pairs = links.flatMap<{ direct: T & Drawn; ends: readonly [LinkEnd, LinkEnd] | null }>(link => {
        const a = byId.get(link.from), b = byId.get(link.to);
        if (!a || !b) return [];
        const ends = arrowEndsBetween(a.box, a.shape, b.box, b.shape, ARROW_HEADROOM);
        if (!ends) return [];
        const { x1, x2, y1, y2 } = ends;
        const points = [{ x: x1, y: y1 }, { x: x2, y: y2 }];
        const direct = { ...link, d: `M ${x1} ${y1} L ${x2} ${y2}`, points, bounds: bounds(points) };
        if (style === 'straight') return [{ direct, ends: null }];
        const paired = Number(directions.has(link.to + '\0' + link.from));
        return [{ direct, ends: [endAt(a, b, outgoing, paired), endAt(b, a, incoming, -paired)] as const }];
    });
    for (const group of [outgoing, incoming]) {
        for (const [id, ends] of group) fanAt(byId.get(id)!, ends);
    }
    return pairs.map(({ direct, ends }) => {
        if (!ends || style === 'straight') return direct;
        const routed = routeOne(ends[0], ends[1], nodes, style);
        return routed ? { ...direct, d: svgPath(routed.path), points: routed.points, bounds: routed.bounds } : direct;
    });
}
