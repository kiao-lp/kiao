import type { CardBox } from '../boardSpots';
import { along, crossesBox, distance, distanceToSegment, dot, grow, mix, overlaps, type Point, type RoutingNode } from './geometry';

interface Link {
    from: string;
    to: string;
    label?: string;
    points: Point[];
    bounds: CardBox;
}

export interface LabelSize { w: number; h: number }

function measurePath(points: Point[]) {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
    const at = (d: number) => {
        if (d <= 0) return points[0];
        const i = lengths.findIndex(length => length >= d);
        if (i < 0) return points[points.length - 1];
        return mix(points[i - 1], points[i], (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1]));
    };
    return { at, length: lengths[lengths.length - 1] };
}

/** Test strokes in the label's own coordinates. A slanted label can overlap
 * its arrow's bounding box while leaving the whole stroke clear. */
function strokeCost(link: Link, origin: Point, axis: Point, normal: Point, box: CardBox, own: boolean) {
    const local = (p: Point) => ({ x: dot(axis, origin, p), y: dot(normal, origin, p) });
    let a = local(link.points[0]), clearance = 40;
    for (let i = 1; i < link.points.length; i++) {
        const b = local(link.points[i]);
        if (crossesBox(a, b, box, 2)) return 500;
        if (!own) clearance = Math.min(clearance, distanceToSegment(origin, link.points[i - 1], link.points[i]));
        a = b;
    }
    return 40 - clearance;
}

function place(link: Link, links: Link[], obstacles: CardBox[], { w, h }: LabelSize) {
    const { at, length } = measurePath(link.points);
    const box = { x: -w / 2, y: -h / 2, w, h };
    const first = Math.min(length / 2, w / 2 + 10);
    const last = Math.max(first, Math.min(length / 2, first + 120));
    let best: { origin: Point; angle: number; bounds: CardBox; cost: number } | undefined;
    for (let d = first; d <= last; d += 8) {
        // Use the direction across the word so a small bend does not turn it upside down.
        const a = at(d - w / 2), b = at(d + w / 2), span = distance(a, b);
        if (span < 0.01) continue;
        // Keep almost vertical words reading upwards while a card moves across the centre line.
        const flip = b.x < a.x ? -1 : 1;
        const axis = Math.abs(b.x - a.x) < 0.06 * span
            ? { x: 0, y: -1 }
            : { x: flip * (b.x - a.x) / span, y: flip * (b.y - a.y) / span };
        const normal = { x: -axis.y, y: axis.x };
        const angle = Math.atan2(axis.y, axis.x) * 180 / Math.PI;
        const width = Math.abs(axis.x) * w + Math.abs(axis.y) * h;
        const height = Math.abs(axis.y) * w + Math.abs(axis.x) * h;
        for (const side of [-1, 1]) {
            const origin = along(at(d), normal, side * (h / 2 + 5));
            const bounds = { x: origin.x - width / 2, y: origin.y - height / 2, w: width, h: height };
            // Prefer a clear spot, then a flat section close to the source.
            let cost = d - first + 4 * (Math.min(length, w) - span);
            if (bounds.x < 2 || bounds.y < 2) cost += 10000;
            for (const obstacle of obstacles) if (overlaps(bounds, obstacle)) cost += 2000;
            const nearby = grow(bounds, 40);
            for (const other of links) {
                if (overlaps(nearby, other.bounds)) cost += strokeCost(other, origin, axis, normal, box, link === other);
            }
            if (!best || cost < best.cost) best = { origin, angle, bounds, cost };
        }
    }
    return best;
}

export function placeLabels(links: Link[], nodes: RoutingNode[], sizes: Map<string, LabelSize>, headers: CardBox[] = []) {
    if (!links.some(link => link.label)) return [];
    const obstacles = [...headers, ...nodes.flatMap(node =>
        [node.glyph, ...node.controls, ...(node.label ? [node.label] : [])])].map(box => grow(box, 3));
    return links.flatMap(link => {
        if (!link.label) return [];
        const size = sizes.get(link.label) ?? { w: 8 * link.label.length, h: 16 };
        const position = place(link, links, obstacles, size);
        if (!position) return [];
        obstacles.push(grow(position.bounds, 4));
        return [{ ...position, text: link.label, from: link.from, to: link.to }];
    });
}
