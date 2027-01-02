import type { BoardFlowNode, BoardSpot, BoardWhole } from './model.js';
import { hybridflowLinkOf } from 'kiao-worker/utils';
import { successors } from './graph.js';

export interface Placement {
    id: string;
    ifMatch: number;
    spot: BoardSpot;
    size?: { w: number; h?: number };
}

export interface GeometryReport {
    cards: { id: string; revision: number; w: number; h: number }[];
    estimatedCards: string[];
}

export function outline({ board, cursor, workflows, flowNodes }: BoardWhole) {
    return {
        board: { id: board.id, link: hybridflowLinkOf(board.slug), name: board.name, description: board.description, slug: board.slug, revision: board.revision },
        cursor,
        workflows: workflows.map(({ id, name, description, revision }) => ({ id, name, description, revision })),
        cards: flowNodes.map((n) => ({
            id: n.id,
            link: hybridflowLinkOf(board.slug, n.id),
            title: n.title,
            type: n.type,
            status: n.status,
            repeatable: n.repeatable,
            revision: n.revision,
            workflow: n.workflow,
            next: n.onSuccess?.flowNodes ?? n.onSuccess?.flowNode,
            archived: n.archived || undefined,
            spot: n.spot,
            size: n.size,
        })),
    };
}

export function arrange(
    { flowNodes, workflows }: BoardWhole, geometry: GeometryReport,
    workflow?: string, columnGap = 40, rowGap = 28,
): Placement[] {
    if (workflow && !workflows.some((w) => w.id === workflow))
        throw new Error('Workflow is missing from this board.');
    const visible = flowNodes.filter((n) => !n.archived);
    const boxes = new Map(geometry.cards.map((c) => [c.id, c]));
    if (boxes.size !== visible.length || visible.some((n) => boxes.get(n.id)?.revision !== n.revision))
        throw new Error('The board changed while reading card dimensions. Plan again.');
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
    const groups = new Map<string, BoardFlowNode[]>();
    const columns = new Map<number, BoardFlowNode[]>();
    for (const n of nodes) {
        const col = rank.get(n.id) ?? 0;
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col)!.push(n);
        const group = n.workflow ?? '';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group)!.push(n);
    }
    // Align each lane's column, keeping room for links entering from another lane.
    // A wide diagram in an independent workflow only affects that workflow.
    const left = new Map<string, number>();
    const laneNextX = new Map<string, number>();
    const fromPredecessors = new Map<string, number>();
    for (const [, members] of [...columns].sort(([a], [b]) => a - b)) {
        const starts = new Map<string, number>();
        for (const n of members) {
            const lane = n.workflow ?? '';
            const x = Math.max(starts.get(lane) ?? laneNextX.get(lane) ?? 48, fromPredecessors.get(n.id) ?? 48);
            starts.set(lane, x);
        }
        for (const n of members) {
            const lane = n.workflow ?? '';
            const x = starts.get(lane)!;
            left.set(n.id, x);
            const nextX = x + boxes.get(n.id)!.w + columnGap;
            laneNextX.set(lane, Math.max(laneNextX.get(lane) ?? 0, nextX));
            for (const id of successors(n)) fromPredecessors.set(id, Math.max(fromPredecessors.get(id) ?? 0, nextX));
        }
    }
    let top = 48;
    const laneGap = 16 + 32 + rowGap; // Bottom of one frame and title of the next.
    // Keep other groups at their existing locations in a scoped layout.
    if (workflow)
        for (const n of visible) {
            if (n.workflow !== workflow && n.spot) top = Math.max(top, n.spot.y + boxes.get(n.id)!.h + laneGap);
        }
    const moves: Placement[] = [];
    for (const lane of groups.values()) {
        const bottom = new Map<number, number>();
        let last = top;
        for (const n of lane) {
            const col = rank.get(n.id) ?? 0;
            const spot = { x: left.get(n.id)!, y: bottom.get(col) ?? top };
            const edge = spot.y + boxes.get(n.id)!.h;
            bottom.set(col, edge + rowGap);
            last = Math.max(last, edge);
            if (spot.x > 2_147_483_647 || spot.y > 2_147_483_647)
                throw new Error(`Layout exceeds canvas coordinates at card ${n.id}.`);
            if (n.spot?.x !== spot.x || n.spot?.y !== spot.y) moves.push({ id: n.id, ifMatch: n.revision, spot });
        }
        top = last + laneGap;
    }
    return moves;
}
