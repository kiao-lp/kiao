import type { BoardFlowNode, BoardSpot, BoardWhole } from './model.js';
import { successors } from './graph.js';

export interface Placement {
    id: string;
    ifMatch: number;
    spot: BoardSpot;
    size?: { w: number; h?: number };
}

export function outline({ board, cursor, workflows, flowNodes }: BoardWhole) {
    return {
        board: { id: board.id, name: board.name, description: board.description, slug: board.slug, revision: board.revision },
        cursor,
        workflows: workflows.map(({ id, name, description, revision }) => ({ id, name, description, revision })),
        cards: flowNodes.map((n) => ({
            id: n.id,
            title: n.title,
            type: n.type,
            status: n.status,
            revision: n.revision,
            workflow: n.workflow,
            next: n.onSuccess?.flowNodes ?? n.onSuccess?.flowNode,
            archived: n.archived || undefined,
            spot: n.spot,
            size: n.size,
        })),
    };
}

// Keep both frame labels and cards clear of adjacent lanes. Natural heights use the
// same conservative envelope as the store's workflow paste.
const width = (n: BoardFlowNode) => Math.max(221, n.size?.w ?? 0);
const height = (n: BoardFlowNode) => Math.max(134, n.size?.h ?? 0);

export function arrange({ flowNodes, workflows }: BoardWhole, workflow?: string): Placement[] {
    if (workflow && !workflows.some((w) => w.id === workflow))
        throw new Error('Workflow is missing from this board.');
    const visible = flowNodes.filter((n) => !n.archived);
    const nodes = workflow ? visible.filter((n) => n.workflow === workflow) : visible;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const incoming = new Map(nodes.map((n) => [n.id, 0]));
    const rank = new Map<string, number>();
    for (const n of nodes)
        for (const id of successors(n)) {
            if (byId.has(id)) incoming.set(id, incoming.get(id)! + 1);
        }
    const queue = nodes.filter((n) => incoming.get(n.id) === 0);
    for (const n of queue) {
        for (const id of successors(n)) {
            if (!byId.has(id)) continue;
            rank.set(id, Math.max(rank.get(id) ?? 0, (rank.get(n.id) ?? 0) + 1));
            incoming.set(id, incoming.get(id)! - 1);
            if (!incoming.get(id)) queue.push(byId.get(id)!);
        }
    }
    const columns: number[] = [];
    const groups = new Map<string, BoardFlowNode[]>();
    for (const n of nodes) {
        const col = rank.get(n.id) ?? 0;
        columns[col] = Math.max(columns[col] ?? 0, width(n));
        const group = n.workflow ?? '';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group)!.push(n);
    }
    let x = 48;
    const left = columns.map((w) => {
        const here = x;
        x += w + 72;
        return here;
    });
    let top = 48;
    // Keep other groups at their existing locations in a scoped layout.
    if (workflow)
        for (const n of visible) {
            if (n.workflow !== workflow && n.spot) top = Math.max(top, n.spot.y + height(n) + 96);
        }
    const moves: Placement[] = [];
    for (const lane of groups.values()) {
        const bottom = new Map<number, number>();
        let last = top;
        for (const n of lane) {
            const col = rank.get(n.id) ?? 0;
            const spot = { x: left[col], y: bottom.get(col) ?? top };
            bottom.set(col, spot.y + height(n) + 56);
            last = Math.max(last, spot.y + height(n));
            if (n.spot?.x !== spot.x || n.spot?.y !== spot.y) moves.push({ id: n.id, ifMatch: n.revision, spot });
        }
        top = last + 96;
    }
    return moves;
}
