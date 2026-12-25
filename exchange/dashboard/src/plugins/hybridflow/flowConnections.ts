import type { FlowNodeSuccess } from './flowNodeSuccess';
import { acceptsPredecessor, chains, joins, FlowNodeType, splits, usesSuccessorList } from './flowNodeType';

interface ConnectedNode {
    id: string;
    title: string;
    type: FlowNodeType;
    archived?: boolean;
    onSuccess: FlowNodeSuccess;
}

export const successorIds = (node: ConnectedNode): string[] =>
    [...new Set([node.onSuccess.flowNode, ...node.onSuccess.flowNodes].filter(Boolean))];

export const predecessors = <T extends ConnectedNode>(nodes: T[], id: string): T[] =>
    nodes.filter(node => successorIds(node).includes(id));

const predecessorCapacity = (type: FlowNodeType): number => {
    if (!acceptsPredecessor(type)) return 0;
    return joins(type) ? Infinity : 1;
};

const successorCapacity = (type: FlowNodeType): number => {
    if (!chains(type)) return 0;
    if (!splits(type)) return 1;
    return type === 'limiter' ? 2 : Infinity;
};

export const canConnect = (nodes: ConnectedNode[], from: string, to: string): boolean => {
    const source = nodes.find(node => node.id === from);
    const target = nodes.find(node => node.id === to);
    if (!source || !target || from === to || successorCapacity(source.type) === 0) return false;
    const capacity = predecessorCapacity(target.type);
    return capacity === Infinity || (capacity > 0 && predecessors(nodes, to).filter(node => node.id !== from).length < capacity);
};

export const canAppendSuccessor = (nodes: ConnectedNode[], from: string, to: string): boolean => {
    const source = nodes.find(node => node.id === from);
    return !!source && canConnect(nodes, from, to)
        && (!splits(source.type) || source.onSuccess.flowNodes.length < successorCapacity(source.type));
};

export const canRetype = (nodes: ConnectedNode[], id: string, type: FlowNodeType): boolean => {
    const capacity = predecessorCapacity(type);
    return capacity === Infinity || predecessors(nodes, id).length <= capacity;
};

/** With a root, check its live connected component. Without one, check the whole live graph. */
export const chainConnectionIssue = (nodes: ConnectedNode[], root?: string): string | null => {
    const live = nodes.filter(node => !node.archived);
    const byId = new Map(live.map(node => [node.id, node]));
    const incoming = new Map<string, string[]>();
    for (const node of live) {
        for (const target of successorIds(node)) {
            if (!byId.has(target)) continue;
            const previous = incoming.get(target) ?? [];
            previous.push(node.id);
            incoming.set(target, previous);
        }
    }
    const seen = new Set<string>();
    const pending = root === undefined ? [...byId.keys()] : [root];
    while (pending.length) {
        const id = pending.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const node = byId.get(id);
        if (!node) continue;
        const declared = successorIds(node);
        const next = declared.filter(target => byId.has(target));
        const previous = incoming.get(id) ?? [];
        const name = node.title || node.id;
        const maxPrevious = predecessorCapacity(node.type);
        if (previous.length > maxPrevious) {
            return maxPrevious === 0
                ? `“${name}” cannot have a predecessor.`
                : `“${name}” can have only one predecessor. Use a gateway to join branches.`;
        }
        // Stored list entries occupy slots even when their targets are absent from the live graph.
        const successorCount = usesSuccessorList(node.type) ? declared.length : next.length;
        if (successorCount > successorCapacity(node.type)) {
            if (node.type === 'limiter') return `“${name}” can have only two successors.`;
            if (node.type === 'system-script') return `“${name}” can have only one successor. Use a gateway to split branches.`;
            return `“${name}” has successors its type does not allow. Use a gateway to split branches.`;
        }
        if (next.includes(id)) return `“${name}” cannot be chained to itself.`;
        pending.push(...next, ...previous);
    }
    return null;
};
