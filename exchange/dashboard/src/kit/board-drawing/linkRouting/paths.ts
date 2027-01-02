import type { BoardLinkStyle } from '../boardLinkStyle';
import { along, clamp, distance, distanceToSegment, dot, horizontal, mix, normals, opposite, type Point, type Side } from './geometry';
import type { LinkEnd, Ports } from './ports';

export type RoutedStyle = Exclude<BoardLinkStyle, 'straight'>;
type Step = { tag: 'L'; to: Point } | { tag: 'Q'; c1: Point; to: Point } | { tag: 'C'; c1: Point; c2: Point; to: Point };
export interface Path { p: Point; steps: Step[] }

export function line(a: Point, b: Point): Path {
    return { p: a, steps: [{ tag: 'L', to: b }] };
}

function cubic(a: Point, c1: Point, c2: Point, b: Point): Path {
    return { p: a, steps: [{ tag: 'C', c1, c2, to: b }] };
}

const pair = (p: Point) => Number(p.x.toFixed(2)) + ' ' + Number(p.y.toFixed(2));

export function svgPath(path: Path): string {
    const commands = ['M ' + pair(path.p)];
    for (const step of path.steps) {
        const points = step.tag === 'L' ? [step.to]
            : step.tag === 'Q' ? [step.c1, step.to] : [step.c1, step.c2, step.to];
        commands.push(step.tag + ' ' + points.map(pair).join(' '));
    }
    return commands.join(' ');
}

/** Subdivide only curved sections. A long straight link needs one collision check per obstacle. */
export function flatten(path: Path): Point[] {
    const points = [path.p];
    function append(a: Point, first: Point, last: Point, b: Point, depth = 0) {
        if (depth === 12 || Math.max(distanceToSegment(first, a, b), distanceToSegment(last, a, b)) < 0.65) {
            points.push(b);
            return;
        }
        const left = mix(a, first, 0.5), middle = mix(first, last, 0.5), right = mix(last, b, 0.5);
        const l = mix(left, middle, 0.5), r = mix(middle, right, 0.5), half = mix(l, r, 0.5);
        append(a, left, l, half, depth + 1);
        append(half, r, right, b, depth + 1);
    }
    for (const step of path.steps) {
        const a = points[points.length - 1];
        if (step.tag === 'L') points.push(step.to);
        else if (step.tag === 'Q') append(a, mix(a, step.c1, 2 / 3), mix(step.to, step.c1, 2 / 3), step.to);
        else append(a, step.c1, step.c2, step.to);
    }
    return points;
}

function simplify(points: Point[]) {
    const out: Point[] = [];
    for (const p of points) {
        if (out.length && distance(p, out[out.length - 1]) < 0.01) continue;
        const a = out.at(-2), b = out.at(-1);
        if (
            a && b &&
            ((a.x === b.x && b.x === p.x && (a.y - b.y) * (p.y - b.y) <= 0) ||
                (a.y === b.y && b.y === p.y && (a.x - b.x) * (p.x - b.x) <= 0))
        )
            out.pop();
        out.push(p);
    }
    return out;
}
export function rounded(points: Point[], radius: number): Path {
    const corners = simplify(points),
        steps: Step[] = [];
    for (let i = 1; i < corners.length - 1; i++) {
        const a = corners[i - 1],
            b = corners[i],
            c = corners[i + 1];
        const before = distance(a, b),
            after = distance(b, c),
            r = Math.min(radius, before / 2, after / 2);
        steps.push({ tag: 'L', to: mix(b, a, r / before) }, { tag: 'Q', c1: b, to: mix(b, c, r / after) });
    }
    steps.push({ tag: 'L', to: corners[corners.length - 1] });
    return { p: corners[0], steps };
}

// Coordinates of the first and last tangents determine the orientation of the head.
function betweenPorts(ports: Ports, start: LinkEnd, finish: LinkEnd, style: RoutedStyle, afterShoulder = false): Path[] {
    const { a, b, s, t } = ports,
        n = normals[s],
        m = normals[t];
    const ahead = dot(n, a, b),
        back = dot(m, b, a),
        span = distance(a, b),
        lateral = horizontal(s);
    const dx = b.x - a.x,
        dy = b.y - a.y;
    if (span < 0.5) return [];
    if (s === opposite[t] && ahead > 0 && Math.abs(lateral ? dy : dx) < 0.1) return [line(a, b)];
    if (s !== t && (ahead <= 0 || back <= 0)) return [];
    const roomForBend = afterShoulder
        ? Math.min(20, 0.12 * Math.abs(lateral ? dy : dx))
        : Math.min(54, 0.34 * Math.abs(lateral ? dy : dx));
    if (s === opposite[t] && ahead < roomForBend) return [];
    if (style === 'curves') {
        if (s === t) {
            const extent = Math.abs(lateral ? dy : dx);
            if (extent < 2) return [];
            return [0.34, 0.66, 1.05].map((f) => {
                const outer = clamp(extent * f, 28, 360);
                return cubic(
                    a,
                    along(a, n, outer + Math.max(0, ahead)),
                    along(b, m, outer + Math.max(0, back)),
                    b,
                );
            });
        }
        let first = 0.66,
            last = 0.66;
        if (s === opposite[t] && (start.fan?.side === s || finish.fan?.side === t)) {
            const spreading = start.fan?.side === s;
            const rank = Math.abs((spreading ? start.fan : finish.fan)!.rank);
            first = spreading ? 0.92 - 0.63 * rank : 0.35 + 0.56 * rank;
            last = spreading ? 0.35 + 0.56 * rank : 0.92 - 0.63 * rank;
        }
        const h1 = Math.min(ahead * first, span * 0.7, 190),
            h2 = Math.min(back * last, span * 0.7, 190);
        return [cubic(a, along(a, n, h1), along(b, m, h2), b)];
    }
    if (s === t) {
        const axis = lateral ? 'x' : 'y';
        const reach = Math.max(0, ahead) + 32;
        const outside = a[axis] + n[axis] * reach;
        return [rounded([a, { ...a, [axis]: outside }, { ...b, [axis]: outside }, b], 18)];
    }
    if (s !== opposite[t]) return [rounded([a, lateral ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b], 20)];
    const fan = start.fan?.side === s ? start.fan : null;
    const merge = finish.fan?.side === t ? finish.fan : null;
    let fraction = 0.5;
    if (fan && !merge) fraction = 0.78 - 0.51 * Math.abs(fan.rank);
    if (merge && !fan) fraction = 0.22 + 0.51 * Math.abs(merge.rank);
    const mid = mix(a, b, fraction);
    const bends = lateral
        ? [
              { x: mid.x, y: a.y },
              { x: mid.x, y: b.y },
          ]
        : [
              { x: a.x, y: mid.y },
              { x: b.x, y: mid.y },
          ];
    return [rounded([a, ...bends, b], 20)];
}

// A wide legend underneath a symbol can occupy the space needed by a steep
// branch. Leave a horizontal shoulder before curving past it.
function shoulder(end: LinkEnd, p: Point, side: Side, other: Point) {
    const label = end.node.label;
    if (!label || !horizontal(side) || p.y > label.y + label.h || other.y < label.y) return 0;
    const boundary = side === 'right' ? label.x + label.w + 9 : label.x - 9;
    return Math.max(0, (boundary - p.x) * normals[side].x);
}
export function quickRoutes(ports: Ports, start: LinkEnd, finish: LinkEnd, style: RoutedStyle): Path[] {
    const { a, b, s, t } = ports;
    if (s === opposite[t]) {
        const alignedGap = dot(normals[s], a, b);
        const offset = Math.abs(horizontal(s) ? a.y - b.y : a.x - b.x);
        if (alignedGap < Math.min(54, 0.34 * offset)) return [];
    }
    const grouped = (end: LinkEnd, side: Side) => end.fan?.side === side && end.fan.count >= 3 && horizontal(side);
    function lead(end: LinkEnd, p: Point, side: Side, other: Point) {
        if (!grouped(end, side)) return shoulder(end, p, side, other);
        const boxes = [end.node.glyph, ...end.node.controls];
        if (end.node.label) boxes.push(end.node.label);
        const limit =
            side === 'right'
                ? Math.max(...boxes.map((box) => box.x + box.w)) + 7
                : Math.min(...boxes.map((box) => box.x)) - 7;
        return Math.max(0, (limit - p.x) * normals[side].x);
    }
    const leave = lead(start, a, s, b),
        enter = lead(finish, b, t, a);
    if (leave + enter < 1) return betweenPorts(ports, start, finish, style);
    const p = along(a, normals[s], leave),
        q = along(b, normals[t], enter);
    const result = [];
    for (const route of betweenPorts({ ...ports, a: p, b: q }, start, finish, style, true)) {
        const steps: Step[] = leave ? [{ tag: 'L', to: p }, ...route.steps] : [...route.steps];
        if (enter) steps.push({ tag: 'L', to: b });
        result.push({ p: a, steps });
    }
    // Adjacent fan members clear the same boundary before they turn. This keeps
    // the outer arc outside the inner arc when a caption is wider than the glyph.
    if (!result.length || (!grouped(start, s) && !grouped(finish, t))) {
        result.push(...betweenPorts(ports, start, finish, style));
    }
    return result;
}
