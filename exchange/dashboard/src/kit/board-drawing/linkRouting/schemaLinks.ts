import type { BoardLinkStyle } from '../boardLinkStyle';
import { edgeOf, type CardBox } from '../boardSpots';
import {
    bounds, center, crossesBox, distance, dot, grow, horizontal, measurePath, normals, overlaps, sides,
    type Point, type RoutingNode, type Side,
} from './geometry';
import { line, svgPath, type RoutedStyle } from './paths';
import { candidatePorts, fanAt, preferences, spreadAlong, type LinkEnd } from './ports';
import { bestRoute, routingNode, type Stroke } from './routeLinks';

interface Arrow extends Stroke { from: string; to: string; schemaId?: string }
interface SchemaLink extends Stroke { schemaId: string; from: string; to: string; d: string }
interface Junction { point: Point; approaches: Side[]; price: number }
interface Departure extends LinkEnd { bySide: Partial<Record<Side, LinkEnd>> }

const STROKE_GAP = 5;

function segments(stroke: Stroke) {
    return {
        stroke,
        parts: stroke.points.slice(1).map((b, i) => {
            const a = stroke.points[i];
            return { a, b, box: bounds([a, b]) };
        }),
    };
}

/** Test a narrow band along each segment. Running alongside another stroke
 * obscures both relations for longer than a single crossing does. */
function crowding(route: Stroke, occupied: ReturnType<typeof segments>[], arrow: Arrow) {
    const area = grow(route.bounds, STROKE_GAP);
    const junction = route.points.at(-1)!;
    const nearby = occupied.filter(other => overlaps(area, other.stroke.bounds));
    let cost = 0;
    const penalties = new Map<Stroke, number>();
    for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1], b = route.points[i], length = distance(a, b);
        if (length < 0.01) continue;
        const box = grow(bounds([a, b]), STROKE_GAP);
        const axis = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
        const normal = { x: -axis.y, y: axis.x };
        const local = (p: Point) => ({ x: dot(axis, a, p), y: dot(normal, a, p) });
        const band = { x: 0, y: -STROKE_GAP, w: length, h: 2 * STROKE_GAP };
        for (const { stroke, parts } of nearby) {
            if (!overlaps(box, stroke.bounds)) continue;
            for (const part of parts) {
                if (!overlaps(box, part.box)) continue;
                const p = local(part.a), q = local(part.b);
                if (!crossesBox(p, q, band)) continue;
                if (Math.abs(q.y - p.y) < 0.5 * Math.abs(q.x - p.x)) penalties.set(stroke, 360);
                else if (!penalties.has(stroke) && (stroke !== arrow || distance(b, junction) > 6)) penalties.set(stroke, 65);
            }
        }
    }
    for (const penalty of penalties.values()) cost += penalty;
    return cost;
}

function junctions(arrow: Arrow): Junction[] {
    const { at, length } = measurePath(arrow.points);
    const middle = length / 2;
    // Leave room for the arrowhead and for the attachment at the source.
    const reach = Math.min(length * 0.32, middle - 14);
    const shifts = reach < 4 ? [0] : reach < 16 ? [0, -reach, reach] : [0, -reach / 2, reach / 2, -reach, reach];
    return shifts.map(shift => {
        const d = middle + shift, point = at(d);
        const a = at(d - 4), b = at(d + 4);
        const approaches: Side[] = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? ['top', 'bottom'] : ['left', 'right'];
        return { point, approaches, price: Math.abs(shift) };
    });
}

/** An obstacle can divert several links onto the same alternative face.
 * Reserve distinct ports on every side facing two or more arrows. */
function spreadDepartures(schema: RoutingNode, ends: Departure[]) {
    if (ends.length < 2) return;
    fanAt(schema, ends);
    const origin = center(schema.box);
    for (const side of sides) {
        if (ends[0].fan?.side === side) continue;
        const facing = ends.filter(end => dot(normals[side], origin, end.otherCenter) > 12);
        if (facing.length < 2) continue;
        const alternatives = facing.map(({ bySide, ...end }) => end);
        spreadAlong(side, alternatives);
        facing.forEach((end, i) => { end.bySide[side] = alternatives[i]; });
    }
}

function routeToArrow(start: Departure, targets: Junction[], walls: RoutingNode[], style: RoutedStyle,
    cost: (stroke: Stroke) => number) {
    const choices = targets.flatMap(({ point, approaches, price }) => {
        const finish = { node: routingNode('', { ...point, w: 0, h: 0 }, 'rect'),
            otherId: start.node.id, otherCenter: center(start.node.box), reciprocal: 0 };
        const preference = preferences(start, finish);
        return sides.flatMap(s => approaches.map(t => {
            const ports = candidatePorts(start.bySide[s] ?? start, finish, s, t, point);
            const axis = horizontal(s) ? 'y' : 'x';
            const offset = Math.abs(ports.a[axis] - ports.b[axis]);
            // On stacked arrows prefer a junction in line with the assigned departure.
            const penalty = start.fan && horizontal(s) === horizontal(t) ? (price + offset) / 2 : price;
            return { finish, ports, price: penalty + preference(start, finish, s, true) };
        }));
    });
    return bestRoute(start, choices, walls, style, cost);
}

function straightToArrow(schema: RoutingNode, targets: Junction[], walls: RoutingNode[], cost: (stroke: Stroke) => number) {
    return targets.map(({ point: b, price }) => {
        const a = edgeOf(schema.box, b.x, b.y);
        const points = [a, b], box = bounds(points);
        const hits = walls.filter(wall => wall !== schema && crossesBox(a, b, wall.box, 6)).length;
        return { points, bounds: box, path: line(a, b),
            hits, cost: price + distance(a, b) + cost({ points, bounds: box }) };
    }).sort((a, b) => a.hits - b.hits || a.cost - b.cost)[0];
}

export function routeSchemaLinks(nodes: RoutingNode[], arrows: Arrow[], style: BoardLinkStyle,
    obstacles: CardBox[] = []): SchemaLink[] {
    if (!arrows.some(arrow => arrow.schemaId)) return [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    const groups = new Map<RoutingNode, Departure[]>();
    const links = arrows.flatMap(arrow => {
        const schema = arrow.schemaId && byId.get(arrow.schemaId);
        if (!schema) return [];
        const targets = junctions(arrow);
        const start: Departure = { node: schema, otherId: arrow.from, otherCenter: targets[0].point, reciprocal: 0, bySide: {} };
        const group = groups.get(schema) ?? [];
        group.push(start);
        groups.set(schema, group);
        return [{ arrow, start, targets }];
    });
    if (style !== 'straight') {
        for (const [schema, ends] of groups) spreadDepartures(schema, ends);
    }

    const walls = [...nodes, ...obstacles.map(box => routingNode('', box, 'rect'))];
    const occupied = arrows.map(segments);
    // Reserve space in a stable order even if a board refresh reorders the cards.
    links.sort((a, b) => a.arrow.from.localeCompare(b.arrow.from) || a.arrow.to.localeCompare(b.arrow.to));
    return links.map(({ arrow, start, targets }) => {
        const cost = (stroke: Stroke) => crowding(stroke, occupied, arrow);
        const routed = style === 'straight' ? undefined : routeToArrow(start, targets, walls, style, cost);
        const route = routed ?? straightToArrow(start.node, targets, walls, cost);
        occupied.push(segments(route));
        return { schemaId: start.node.id, from: arrow.from, to: arrow.to, d: svgPath(route.path),
            points: route.points, bounds: route.bounds };
    });
}
