import { randomUUID } from 'node:crypto';
import type { BoardFlowNode, NewBoardFlowNode } from './model.js';

export const isManualTask = (type: string) => type === 'human' || type === 'hybrid';

export function successors(node: BoardFlowNode) {
    return node.onSuccess?.flowNodes ?? (node.onSuccess?.flowNode ? [node.onSuccess.flowNode] : []);
}

/** Local keys let one request name cards, branches and schemas before the store has assigned IDs. */
export function authorCards(cards: (NewBoardFlowNode & { key?: string })[]) {
    const keys = new Map<string, string>();
    for (const { key, id } of cards) {
        if (!key) continue;
        if (keys.has(key)) throw new Error(`Duplicate batch key "${key}".`);
        keys.set(key, id ?? randomUUID());
    }
    const resolve = (ref: string) => {
        if (!ref.startsWith('@')) return ref;
        const found = keys.get(ref.slice(1));
        if (!found) throw new Error(`Unknown batch reference "${ref}".`);
        return found;
    };
    const nodes = cards.map(({ key, ...node }) => {
        if (key) node.id = keys.get(key);
        const link = node.onSuccess;
        if (link) {
            node.onSuccess = { ...link };
            if (link.flowNode) node.onSuccess.flowNode = resolve(link.flowNode);
            if (link.flowNodes) node.onSuccess.flowNodes = link.flowNodes.map(resolve);
        }
        if (node.routes) node.routes = node.routes.map((r) => ({ ...r, flowNode: resolve(r.flowNode) }));
        if (node.call?.startId) node.call = { ...node.call, startId: resolve(node.call.startId) };
        if (node.inputType) node.inputType = resolve(node.inputType);
        if (node.outputType) node.outputType = resolve(node.outputType);
        if (node.valueType) node.valueType = resolve(node.valueType);
        return node;
    });
    const archived = new Set(nodes.flatMap(n => n.archived && n.id ? [n.id] : []));
    for (const node of nodes) validateCard(node, archived);
    return { nodes, keys: Object.fromEntries(keys) };
}

function validateCard(node: NewBoardFlowNode, archived: ReadonlySet<string>) {
    const type = node.type!;
    const label = node.title || node.id || type;
    const fail = (why: string) => {
        throw new Error(`${label} (${type}): ${why}`);
    };
    const branches = node.onSuccess?.flowNodes ?? [];
    const usesSuccessorList = ['gateway', 'exclusive-gateway', 'limiter', 'system-script'].includes(type);
    if (node.onSuccess?.flowNode && usesSuccessorList) fail('Use onSuccess.flowNodes for this type.');
    if (branches.length && !usesSuccessorList) fail('This type takes a single onSuccess.flowNode.');
    if (!node.archived) {
        const target = node.onSuccess?.flowNode;
        if (target && !archived.has(target) && ['end', 'shutdown', 'note', 'role', 'value'].includes(type))
            fail('This type cannot have successors.');
        const count = branches.filter(id => !archived.has(id)).length;
        if (type === 'limiter' && !archived.has(branches[0]) && count > 2) fail('A limiter accepts two branches.');
        if (type === 'system-script' && count > 1) fail('A script accepts one successor.');
    }
    if (node.routes?.length && type !== 'exclusive-gateway' && type !== 'system-script')
        fail('Only exclusive gateways and scripts accept routes.');
    if (node.routes?.some((r) => !branches.includes(r.flowNode)))
        fail('Each route must target a linked successor.');
    if (node.at && node.duration) fail('Choose a schedule or a duration.');
    if (node.enabled !== undefined && type !== 'kiao-ready') fail('Only Kiao Ready events take enabled.');
    if (node.deleteWorkflowFolder && type !== 'end') fail('Only End events can delete the workflow folder.');
    if (node.call && type !== 'call') fail('Only Call tasks take call options.');
    if (node.harnessUsage && type !== 'harness-usage') fail('Only Harness usage events take a usage condition.');
    if (node.harnessUsage?.windowMinutes && !node.harnessUsage.harness) fail('Choose a harness for this limit.');
    if (node.assignee?.trim() && !isManualTask(type)) fail('Only Human and Hybrid tasks have an assignee.');
    if (node.multiPartTemplate && type !== 'ai' && type !== 'call' && !isManualTask(type))
        fail('Only tasks have description templates.');
}
