import { along, center, clamp, distance, dot, horizontal, normals, opposite, sides, type Point, type RoutingNode, type Side } from './geometry';

export interface LinkEnd {
    node: RoutingNode;
    otherId: string;
    otherCenter: Point;
    reciprocal: number;
    fan?: { side: Side; rank: number; count: number };
}

export interface Ports {
    a: Point;
    b: Point;
    s: Side;
    t: Side;
}

function projectedSide(from: Point, to: Point): Side {
    const dx = to.x - from.x,
        dy = to.y - from.y;
    return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';
}

// Neighbours in a column share the gateway side facing that column. Order follows
// their transverse position, so branches keep their order at departures and merges.
export function fanAt(node: RoutingNode, ends: LinkEnd[]) {
    if (ends.length < 2) return;
    const middle = center(node.glyph);
    const facing = sides.filter((side) =>
        ends.every((end) => dot(normals[side], middle, end.otherCenter) > 12),
    );
    if (!facing.length) return;
    const mean = ends.reduce(
        (s, e) => ({ x: s.x + e.otherCenter.x / ends.length, y: s.y + e.otherCenter.y / ends.length }),
        { x: 0, y: 0 },
    );
    const side = facing.includes(projectedSide(middle, mean)) ? projectedSide(middle, mean) : facing[0];
    spreadAlong(side, ends);
}

export function spreadAlong(side: Side, ends: LinkEnd[]) {
    if (ends.length < 2) return;
    const axis = horizontal(side) ? 'y' : 'x';
    const ordered = [...ends].sort(
        (a, b) => a.otherCenter[axis] - b.otherCenter[axis] || a.otherId.localeCompare(b.otherId),
    );
    ordered.forEach((end, i) => {
        end.fan = { side, rank: (2 * i) / (ordered.length - 1) - 1, count: ordered.length };
    });
}

function glyphBorder(node: RoutingNode, side: Side, offset: number) {
    const box = node.glyph,
        c = center(box),
        n = normals[side];
    const lateral = horizontal(side);
    const crossRadius = (lateral ? box.h : box.w) / 2;
    const radius = (lateral ? box.w : box.h) / 2;
    const ratio = clamp(offset / crossRadius, -0.94, 0.94);
    let reach = radius;
    if (node.shape === 'event') reach *= Math.sqrt(1 - ratio * ratio);
    if (node.shape === 'diamond') reach *= 1 - Math.abs(ratio);
    const p = along(c, n, reach);
    if (lateral) p.y += offset;
    else p.x += offset;
    if (
        side === 'bottom' &&
        node.label &&
        p.x >= node.label.x - 2 &&
        p.x <= node.label.x + node.label.w + 2
    ) {
        p.y = Math.max(p.y, node.label.y + node.label.h + 2);
    }
    // Hybridflow draws the connector button astride the right tip of a symbol.
    if (side === 'right') {
        for (const control of node.controls) {
            if (control.connector && p.y >= control.y - 1 && p.y <= control.y + control.h + 1) {
                p.x = Math.max(p.x, control.x + control.w);
            }
        }
    }
    return p;
}

function port(end: LinkEnd, side: Side, shared?: number) {
    const box = end.node.glyph;
    const radius = (horizontal(side) ? box.h : box.w) / 2;
    const fan = end.fan?.side === side ? end.fan : null;
    const spread = fan ? Math.min(0.9, 0.43 + 0.1 * (fan.count - 2)) * radius : 0;
    // Bidirectional links use opposite halves of a face even on the same row.
    const n = normals[side];
    const lane = end.reciprocal * (horizontal(side) ? n.x : -n.y) * Math.min(14, radius * 0.32);
    const offset = fan ? fan.rank * spread : (shared ?? lane);
    return glyphBorder(end.node, side, offset);
}

export function candidatePorts(start: LinkEnd, finish: LinkEnd, s: Side, t: Side, junction?: Point): Ports {
    let a = port(start, s),
        b = junction ?? port(finish, t);
    const lateral = horizontal(s),
        axis = lateral ? 'y' : 'x';
    const sizeKey = lateral ? 'h' : 'w';
    if (opposite[s] === t) {
        const ca = center(start.node.glyph),
            cb = center(finish.node.glyph);
        const diff = Math.abs(a[axis] - b[axis]);
        const gap = dot(normals[s], a, b);
        const span = start.node.glyph[sizeKey];
        const band = (junction ? span : Math.min(span, finish.node.glyph[sizeKey])) * 0.3;
        if (gap > 0 && diff <= Math.max(3, Math.min(band, gap * 0.42))) {
            const lockA = start.node.shape !== 'rect' || start.fan?.side === s;
            const lockB = !!junction || finish.node.shape !== 'rect' || finish.fan?.side === t;
            const align = lockA ? a[axis] : lockB ? b[axis] : (a[axis] + b[axis]) / 2;
            if (!lockA) a = port(start, s, align - ca[axis]);
            if (!lockB) b = port(finish, t, align - cb[axis]);
        }
    }
    // A junction touches its arrow exactly. Only a marker needs headroom.
    const back = junction ? 0 : Math.min(2, distance(a, b) / 3);
    return { s, t, a, b: along(b, normals[t], back) };
}

export function preferences(start: LinkEnd, finish: LinkEnd) {
    const a = center(start.node.glyph),
        b = center(finish.node.glyph);
    const dx = b.x - a.x,
        dy = b.y - a.y;
    const xGap = Math.abs(dx) - (start.node.glyph.w + finish.node.glyph.w) / 2;
    const yGap = Math.abs(dy) - (start.node.glyph.h + finish.node.glyph.h) / 2;
    const sx = dx < 0 ? 'left' : 'right',
        sy = dy < 0 ? 'top' : 'bottom';
    const vertical = yGap > 0 && Math.abs(dx) <= Math.min(42, Math.abs(dy) * 0.34);
    const level = xGap > 0 && Math.abs(dy) <= Math.min(26, Math.abs(dx) * 0.32);
    return (end: LinkEnd, other: LinkEnd, side: Side, first: boolean) => {
        const direction = first ? 1 : -1;
        let cost =
            31 *
            (1 -
                (direction * (dx * normals[side].x + dy * normals[side].y)) /
                    Math.max(1, Math.hypot(dx, dy)));
        if (vertical && side !== (first ? sy : opposite[sy])) cost += 140;
        if (level && side !== (first ? sx : opposite[sx])) cost += 110;
        if (end.fan && end.fan.side !== side) cost += end.fan.count >= 3 ? 240 : 135;
        if (other.fan && side !== opposite[other.fan.side]) {
            const room = horizontal(other.fan.side) ? xGap : yGap;
            if (room > 38) cost += 118;
        }
        return cost;
    };
}
