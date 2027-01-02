import type { CardBox } from '../boardSpots';
import { distance, dot, grow, horizontal, normals, type Side, type Point } from './geometry';
import type { Ports } from './ports';

export const CLEARANCE = 16;

function outside(p: Point, box: CardBox, side: Side): Point {
    if (side === 'left') return { x: box.x - CLEARANCE, y: p.y };
    if (side === 'right') return { x: box.x + box.w + CLEARANCE, y: p.y };
    if (side === 'top') return { x: p.x, y: box.y - CLEARANCE };
    return { x: p.x, y: box.y + box.h + CLEARANCE };
}

interface Visit { key: number; cost: number; estimate: number }

/** Keep the lowest estimated total cost at the end of the frontier. */
function schedule(queue: Visit[], next: Visit) {
    let low = 0, high = queue.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (next.estimate < queue[mid].estimate) low = mid + 1;
        else high = mid;
    }
    queue.splice(low, 0, next);
}

/** A* on the horizontal and vertical lines through padded obstacle boundaries.
 * The incoming axis is part of the state so a turn can cost more than a straight step. */
export function searchCorridor(ports: Ports, from: CardBox, to: CardBox, obstacles: CardBox[]): Point[] | null {
    const { a, b, s, t } = ports;
    const source = outside(a, from, s), target = outside(b, to, t);
    if (Math.min(source.x, source.y, target.x, target.y) < 2) return null;
    const walls = obstacles.map(box => grow(box, CLEARANCE));
    const blocked = (x: number, y: number) =>
        walls.some(r => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h);
    if (blocked(source.x, source.y) || blocked(target.x, target.y)) return null;
    const coordinates = (axis: 'x' | 'y', size: 'w' | 'h') =>
        [...new Set([2, source[axis], target[axis], ...walls.flatMap(r => [r[axis], r[axis] + r[size]])])]
            .filter(value => value >= 2).sort((x, y) => x - y);
    const xs = coordinates('x', 'w'), ys = coordinates('y', 'h');
    const nx = xs.length, limit = nx * ys.length;
    const indexOf = (p: Point) => ys.indexOf(p.y) * nx + xs.indexOf(p.x);
    const point = (i: number) => ({ x: xs[i % nx], y: ys[Math.floor(i / nx)] });
    const sourceIndex = indexOf(source), targetIndex = indexOf(target);
    const start = 2 * sourceIndex + (horizontal(s) ? 0 : 1);
    const best = new Map([[start, 0]]), previous = new Map<number, number>();
    const queue: Visit[] = [{ key: start, cost: 0, estimate: 0 }];
    while (queue.length) {
        const { key, cost } = queue.pop()!;
        if (cost !== best.get(key)) continue;
        const current = Math.floor(key / 2), p = point(current);
        if (current === targetIndex) {
            const path: Point[] = [];
            for (let k: number | undefined = key; k !== undefined; k = previous.get(k)) {
                path.push(point(Math.floor(k / 2)));
            }
            return [a, ...path.reverse(), b];
        }
        for (const [index, axis] of [[current - 1, 0], [current + 1, 0], [current - nx, 1], [current + nx, 1]]) {
            if (index < 0 || index >= limit || (axis === 0 && Math.floor(index / nx) !== Math.floor(current / nx))) continue;
            const q = point(index);
            // Every wall boundary is a grid line, so the midpoint decides the
            // entire open segment between two neighbouring intersections.
            if ((current === sourceIndex && dot(normals[s], p, q) < 0)
                || (index === targetIndex && dot(normals[t], q, p) < 0)
                || blocked((p.x + q.x) / 2, (p.y + q.y) / 2)) continue;
            const turns = Number(key % 2 !== axis) + Number(index === targetIndex && axis !== (horizontal(t) ? 0 : 1));
            const nextCost = cost + distance(p, q) + 30 * turns, next = 2 * index + axis;
            if (nextCost >= (best.get(next) ?? Infinity)) continue;
            best.set(next, nextCost);
            previous.set(next, key);
            schedule(queue, { key: next, cost: nextCost, estimate: nextCost + Math.abs(q.x - target.x) + Math.abs(q.y - target.y) });
        }
    }
    return null;
}
