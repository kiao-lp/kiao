import type { CardBox, SymbolKind } from '../boardSpots';
import type { FlowNodeSpot as Point } from '../flowNodeSpot';
export type { Point };

/** Board coordinates use the browser layout grid, including rotated symbol bounds. */
export const canvasPixel = (value: number) => Math.round(value * 64) / 64;

export interface SymbolDetails {
    glyph: CardBox;
    label?: CardBox;
    controls: (CardBox & { connector: boolean })[];
}

export interface RoutingNode extends SymbolDetails {
    id: string;
    box: CardBox;
    shape: SymbolKind;
}

export const normals = {
    right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 },
};
export type Side = keyof typeof normals;
export const sides: Side[] = ['right', 'left', 'top', 'bottom'];
export const opposite: Record<Side, Side> = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' };
export const horizontal = (side: Side) => normals[side].x !== 0;
export const center = (box: CardBox): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const along = (p: Point, normal: Point, length: number) => ({ x: p.x + normal.x * length, y: p.y + normal.y * length });
export const dot = (normal: Point, a: Point, b: Point) => (b.x - a.x) * normal.x + (b.y - a.y) * normal.y;
export const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const grow = (box: CardBox, pad: number): CardBox => ({ x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad });
export const overlaps = (a: CardBox, b: CardBox) =>
    a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

export function bounds(points: Point[]): CardBox {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const p of points) {
        left = Math.min(left, p.x); top = Math.min(top, p.y);
        right = Math.max(right, p.x); bottom = Math.max(bottom, p.y);
    }
    return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Positions along the drawn stroke, including bends and detours. */
export function measurePath(points: Point[]) {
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

/** Clip the segment to the open rectangle. Travel along a corridor boundary is allowed. */
export function crossesBox(a: Point, b: Point, box: CardBox, pad = 0): boolean {
    let enter = 0, leave = 1;
    for (const axis of ['x', 'y'] as const) {
        const low = box[axis] - pad, high = box[axis] + (axis === 'x' ? box.w : box.h) + pad;
        const delta = b[axis] - a[axis];
        if (Math.max(a[axis], b[axis]) <= low || Math.min(a[axis], b[axis]) >= high) return false;
        if (delta === 0) continue;
        const t1 = (low - a[axis]) / delta, t2 = (high - a[axis]) / delta;
        enter = Math.max(enter, Math.min(t1, t2));
        leave = Math.min(leave, Math.max(t1, t2));
    }
    return enter < leave;
}

export function distanceToSegment(point: Point, a: Point, b: Point): number {
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    if (squared === 0) return distance(point, a);
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / squared, 0, 1);
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

export function crossesEndpoint(a: Point, b: Point, node: RoutingNode): boolean {
    // Allow subpixel differences between CSS outlines and flattened SVG curves.
    const inset = -0.75;
    if ((node.label && crossesBox(a, b, node.label, inset))
        || node.controls.some(box => crossesBox(a, b, box, inset))) return true;
    if (!crossesBox(a, b, node.glyph, inset)) return false;
    const c = center(node.glyph), radius = node.glyph.w / 2;
    if (node.shape === 'event') return distanceToSegment(c, a, b) < radius + inset;
    if (node.shape === 'diamond') {
        const rotate = (p: Point) => ({ x: p.x - c.x + p.y - c.y, y: p.x - c.x - (p.y - c.y) });
        return crossesBox(rotate(a), rotate(b), { x: -radius, y: -radius, w: 2 * radius, h: 2 * radius }, inset * Math.SQRT2);
    }
    return true;
}
