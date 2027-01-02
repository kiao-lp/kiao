import { dcmsLinkOf } from 'kiao-worker/utils';
import type { FlowNode } from './boardContent';
import type { ContextGroup, BoardGroup, Workflow } from './service/types';

const contextSlot = /\{\{\s*(?:(input|board|workflow|context)(?:\.([^{}\s]+))?|role\.([A-Za-z0-9_-]+))\s*\}\}|\{\{\s*(boardFolder|workflowFolder)\s*\}\}(\/?)/g;

export const hasContextReference = (text: string): boolean => text.search(contextSlot) !== -1;

export interface NodeContext {
    input?: unknown;
    board?: BoardGroup | null;
    workflow?: Workflow;
    roles?: ReadonlyMap<string, string>;
}

export const roleValues = (nodes: readonly FlowNode[]): ReadonlyMap<string, string> => {
    const roles = new Map<string, string>();
    for (const node of nodes) {
        if (node.type === 'role' && !node.archived && node.roleId) {
            roles.set(node.roleId, node.people?.join(', ') ?? '');
        }
    }
    return roles;
};

type TemplateKind = 'node' | 'value' | 'folder';
type Scope = { name: 'board' | 'workflow'; group: ContextGroup; folder?: string };

const normalizeFolder = (value: string): string | undefined => {
    if (!value.trim() || value.includes('\0')) return undefined;
    const segments: string[] = [];
    for (const segment of value.split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            if (!segments.length) return undefined;
            segments.pop();
        } else {
            segments.push(segment);
        }
    }
    return dcmsLinkOf(segments.join('/'));
};

function contextResolver({ input, board, workflow, roles }: NodeContext) {
    const scopes: Scope[] = [];
    if (board) scopes.push({ name: 'board', group: board, folder: board.boardFolder });
    if (workflow) scopes.push({ name: 'workflow', group: workflow, folder: workflow.workflowFolder });
    const active = new Set<string>();
    const cache = new Map<string, unknown>();
    const cached = (key: string, read: () => unknown): unknown => {
        if (cache.has(key)) return cache.get(key);
        if (active.has(key)) return undefined;
        active.add(key);
        const value = read();
        active.delete(key);
        cache.set(key, value);
        return value;
    };

    const render = (text: string, stack: Scope[], strict: boolean, kind: TemplateKind): string | undefined => {
        let missing = false;
        const result = text.replace(contextSlot, (slot, namespace, path, role, folder, slash) => {
            const value = reference(kind, stack, slot, namespace, path, role, folder, slash);
            if (value !== undefined) return typeof value === 'string' ? value : JSON.stringify(value);
            missing = true;
            return slot;
        });
        return strict && missing ? undefined : result;
    };

    function expand(value: unknown, stack: Scope[]): unknown {
        if (typeof value === 'string') {
            const match = value.matchAll(contextSlot).next().value;
            if (!match) return value;
            if (match[0] === value) return reference('value', stack, value, match[1], match[2], match[3], match[4], match[5]);
            return render(value, stack, true, 'value');
        }
        if (Array.isArray(value)) {
            const items = value.map(item => expand(item, stack));
            return items.includes(undefined) ? undefined : items;
        }
        if (value && typeof value === 'object') {
            const entries = Object.entries(value).map(([k, v]) => [k, expand(v, stack)] as const);
            return entries.some(([, v]) => v === undefined) ? undefined : Object.fromEntries(entries);
        }
        return value;
    }

    function field(namespace: string, key: string, stack: Scope[]): unknown {
        for (let i = stack.length - 1; i >= 0; i--) {
            const { name, group } = stack[i];
            if (namespace !== 'context' && name !== namespace) continue;
            if (key === 'id' || key === 'name') return group[key];
            if (group.values && Object.hasOwn(group.values, key)) {
                return cached(name + '.' + key, () => expand(group.values![key], stack.slice(0, i + 1)));
            }
        }
    }

    function reference(kind: TemplateKind, stack: Scope[], slot: string, namespace: string, path?: string, role?: string, folder?: string, slash = ''): unknown {
        if (kind === 'value' && (namespace === 'input' || role)) return slot;
        if (kind === 'folder' && namespace === 'input') return undefined;
        if (role) return roles?.get(role);
        if (folder) {
            const i = stack.findIndex(scope => scope.name + 'Folder' === folder);
            const expr = stack[i]?.folder;
            if (!expr) return undefined;
            const link = cached(folder, () => normalizeFolder(render(expr, stack.slice(0, i + 1), true, 'folder') ?? ''));
            return typeof link === 'string' && link !== '/' ? link + slash : link;
        }
        const segments = path?.split('.') ?? [];
        let value = input;
        if (namespace !== 'input') {
            const key = segments.shift();
            if (key !== undefined) value = field(namespace, key, stack);
            else {
                const groups = stack.filter(scope => namespace === 'context' || scope.name === namespace);
                if (!groups.length) return undefined;
                const keys = new Set(['id', 'name', ...groups.flatMap(({ group }) => Object.keys(group.values ?? {}))]);
                const entries = Array.from(keys, k => [k, field(namespace, k, stack)] as const);
                return entries.some(([, v]) => v === undefined) ? undefined : Object.fromEntries(entries);
            }
        }
        for (const key of segments) {
            if (Array.isArray(value)) {
                if (!/^[+-]?\d+$/.test(key)) return undefined;
                value = value[Number(key)];
            } else {
                if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
                value = (value as Record<string, unknown>)[key];
            }
        }
        return value;
    }

    return {
        render: (text: string, strict: boolean) => render(text, scopes, strict, 'node'),
        *unresolved(text: string) {
            for (const [slot, namespace, path, role, folder, slash] of text.matchAll(contextSlot)) {
                if (reference('node', scopes, slot, namespace, path, role, folder, slash) === undefined) {
                    yield {
                        reference: folder && slash ? slot.slice(0, -1) : slot,
                        missingInputPath: namespace === 'input' && input === undefined ? path?.split('.') ?? [] : undefined,
                    };
                }
            }
        },
    };
}

/** Keep missing references visible in display text. */
export const renderNodeContext = (text: string, context: NodeContext): string =>
    hasContextReference(text) ? contextResolver(context).render(text, false)! : text;

export const unresolvedContextReferences = (text: string, context: NodeContext) =>
    hasContextReference(text) ? contextResolver(context).unresolved(text) : [];

export const resolveWorkflowFolder = (workflow?: Workflow, roles?: NodeContext['roles'], board?: BoardGroup | null): string | undefined =>
    contextResolver({ workflow, roles, board }).render('{{workflowFolder}}', true);
