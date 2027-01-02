import { hybridflowLinkOf } from 'kiao-worker/utils';
import { boardSlug, linkedNode } from './links.js';
import { successors } from './graph.js';
import { createHash } from 'node:crypto';
import {
    collectRenderNodes,
    instantiateTemplate,
    kbElExprParse,
    prepareClipboardTemplates,
    type KiaoElHeap,
    type KiaoElObject,
    type TemplateClip,
} from 'kiao-worker/template-lang';
import type { HybridflowApi } from './api.js';
import type { BoardFlowNode, BoardSpot } from './model.js';

export interface InstantiateOptions {
    source: string;
    workflow?: string;
    cards?: string[];
    chain?: string;
    destination?: string;
    destinationWorkflow?: string;
    name?: string;
    spot?: BoardSpot;
    setValues?: Record<string, unknown>;
    answers?: Record<string, string | KiaoElObject>;
    sections?: Record<string, string[]>;
    preview?: boolean;
    includeRendered?: boolean;
    ifSource?: string;
}

function copyFields({
    chat,
    secondaryChats,
    executionChat,
    run,
    output,
    revision,
    createdAt,
    updatedAt,
    remainingPasses,
    completion,
    ...fields
}: BoardFlowNode) {
    return fields;
}

function selectCards(nodes: BoardFlowNode[], ids: string[], follow: boolean) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const selected = new Set(ids);
    for (const id of selected) {
        const node = byId.get(id);
        if (!node) throw new Error(`Card ${id} is missing from the source board.`);
        if (follow) for (const next of successors(node)) selected.add(next);
    }
    return nodes.filter((node) => selected.has(node.id)).map(copyFields);
}

async function sourceClip(api: HybridflowApi, options: InstantiateOptions) {
    const { source, workflow, cards, chain, name, setValues, destinationWorkflow, destination, spot } = options;
    if ([workflow, cards, chain].filter(Boolean).length > 1)
        throw new Error('Select one workflow, cards, or chain.');
    if (workflow || cards || chain) {
        if (destinationWorkflow && workflow)
            throw new Error('A copied workflow becomes a new group on the destination board.');
        if ((name || setValues) && !workflow) throw new Error('name and setValues apply to a board or workflow.');
    } else if (destination || destinationWorkflow || spot) {
        throw new Error(
            'For a whole board, supply a new name. To place a copy on an existing board, select workflow, cards or chain.',
        );
    }
    if (workflow) {
        const clipboard = await api.copyWorkflow(source, workflow);
        return {
            kind: 'workflow' as const,
            clipboard: {
                ...clipboard,
                workflow: {
                    ...clipboard.workflow,
                    name: name ?? clipboard.workflow.name,
                    values: { ...clipboard.workflow.values, ...setValues },
                },
            },
        };
    }
    const { board, workflows, flowNodes } = await api.getBoard(source);
    if (cards || chain) {
        const selected = selectCards(flowNodes, cards ?? [chain!], !!chain);
        return { kind: 'nodes' as const, flowNodes: selected };
    }
    return {
        kind: 'board' as const,
        board: {
            name: name ?? board.name,
            description: board.description,
            boardFolder: board.boardFolder,
            files: board.files,
            folderId: board.folderId,
            values: { ...board.values, ...setValues },
        },
        workflows: workflows.map(({ id, name, description, files, values, workflowFolder }) => ({
            id,
            name,
            description,
            files,
            values,
            workflowFolder,
        })),
        flowNodes: flowNodes.map(copyFields),
    };
}

function renderClip<T extends TemplateClip>(clip: T, { answers = {}, sections = {} }: InstantiateOptions) {
    const prepared = prepareClipboardTemplates(clip, (node) => String(node.type ?? 'human'));
    const heap: KiaoElHeap = Object.create(null);
    for (const [key, answer] of Object.entries(answers)) {
        heap[key] = typeof answer === 'string' ? { type: 'text', value: answer } : answer;
    }
    const bindings = new Map<string, Set<string>>();
    const options: { field: string; group: string; label: string; choices: string[] }[] = [];
    const fields = prepared.groups.flatMap((group) =>
        group.fields.map((field) => {
            const choices = field.template.subTemplates.filter((s) => s.defaultText != null).map((s) => s.id);
            if (choices.length) options.push({ field: field.id, group: group.title, label: field.label, choices });
            const chosen = Object.hasOwn(sections, field.id) ? sections[field.id] : [];
            for (const key of chosen)
                if (!choices.includes(key)) throw new Error(`Unknown optional section ${key} in ${field.id}.`);
            const enabled = Object.fromEntries(chosen.map((key) => [key, true]));
            collectRenderNodes(
                field.template.rootTemplate.textTemplate,
                field.template,
                enabled,
                new Set(),
                undefined,
                (key, token) => {
                    const expressions = bindings.get(key) ?? new Set<string>();
                    expressions.add(token);
                    bindings.set(key, expressions);
                },
            );
            return { ...field, enabled };
        }),
    );
    for (const key of Object.keys(sections))
        if (!fields.some((f) => f.id === key)) throw new Error(`Unknown section field ${key}.`);
    for (const [key, expressions] of bindings) {
        for (const token of expressions) {
            const { field, defaultValue, enumValues } = kbElExprParse(token);
            const fallback = defaultValue ?? enumValues?.[0];
            if (!Object.hasOwn(answers, key) && fallback !== undefined) {
                const entry = (heap[key] ??= { type: 'text', value: '' });
                if (field === 'value') entry.value = fallback;
                else entry.object = { ...entry.object, [field]: fallback };
            }
            if (enumValues && heap[key] && !enumValues.includes(heap[key].value))
                throw new Error(`Answer ${key} must be one of ${enumValues.join(', ')}.`);
        }
    }
    const unresolved = new Set<string>();
    const result = Object.fromEntries(
        fields.map((f) => [f.id, instantiateTemplate(heap, f.template, f.enabled, (x) => unresolved.add(x))]),
    );
    return {
        filled: prepared.apply(result),
        variables: [...bindings.values()].flatMap((tokens) => [...tokens]),
        sections: options,
        missing: [...unresolved],
        rendered: result,
    };
}

export async function instantiate(api: HybridflowApi, args: InstantiateOptions) {
    if (!args.preview && !args.workflow && !args.chain && !args.cards && !args.name?.trim())
        throw new Error('A whole-board instance needs a new unique name.');
    const clip = await sourceClip(api, args);
    const fingerprint = createHash('sha256').update(JSON.stringify(clip)).digest('hex');
    if (args.ifSource && args.ifSource !== fingerprint)
        throw new Error('Source configuration changed. Preview again before applying.');
    const { filled, rendered, ...report } = renderClip(clip, args);
    if (args.preview) return { fingerprint, ...report, rendered: args.includeRendered ? rendered : undefined };
    if (report.missing.length)
        throw new Error(
            `Unresolved template expressions: ${report.missing.join(', ')}. Supply answers or preview the active sections.`,
        );
    const destination = args.destination ?? args.source;
    if (filled.kind === 'board') {
        const { board, workflows, flowNodes } = await api.operations.pasteBoard({
            board: filled.board,
            workflows: filled.workflows,
            flowNodes: filled.flowNodes,
        });
        return {
            board: board.slug,
            link: hybridflowLinkOf(board.slug),
            id: board.id,
            workflows: workflows.map((w) => ({ id: w.id, name: w.name })),
            cards: flowNodes.map(node => linkedNode(board.slug, identity(node))),
        };
    }
    const slug = await boardSlug(api, destination);
    const card = (node: BoardFlowNode) => linkedNode(slug, identity(node));
    if (filled.kind === 'workflow') {
        const { workflow, flowNodes } = await api.pasteWorkflow(destination, filled.clipboard, args.spot);
        return { board: destination, workflow: workflow.id, cards: flowNodes.map(card) };
    }
    const { flowNodes } = await api.operations.pasteCards(
        destination,
        filled.flowNodes,
        args.destinationWorkflow,
        args.spot,
    );
    return { board: destination, cards: flowNodes.map(card) };
}

const identity = ({ id, title }: BoardFlowNode) => ({ id, title });
