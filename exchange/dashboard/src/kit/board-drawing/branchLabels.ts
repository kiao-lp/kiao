import type { DrawingNode } from './drawing';

export const MAX_BRANCH_LABEL = 32;
export const LIMITER_LABELS = ['>0', '0'] as const;

export function branchLabel(node: DrawingNode, index: number): string | undefined {
    if (node.type !== 'exclusive-gateway' && node.type !== 'limiter') return undefined;
    const target = node.onSuccess.flowNodes[index];
    if (node.branchLabels && Object.hasOwn(node.branchLabels, target)) return node.branchLabels[target];
    return node.type === 'limiter' ? LIMITER_LABELS[index] : undefined;
}

/** Keep only labels for links that survive an edit, import or copy. */
export function readBranchLabels(raw: unknown, type: string | undefined, linked: string[], minted?: Map<string, string>) {
    if (type !== 'exclusive-gateway' && type !== 'limiter') return undefined;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const entries = linked.flatMap(id => {
        const target = minted ? minted.get(id) : id;
        const label = (raw as Record<string, unknown>)[id];
        if (!target || typeof label !== 'string' || !label.trim()) return [];
        return [[target, label.trim()] as const];
    });
    return entries.length ? Object.fromEntries(entries) : undefined;
}
