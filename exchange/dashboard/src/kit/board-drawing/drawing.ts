import { DEFAULT_LINK_STYLE, isBoardLinkStyle, type BoardLinkStyle } from './boardLinkStyle';
import { type CardBox, CANVAS_MARGIN, type LayoutFlowNode } from './boardSpots';
import { readBranchLabels } from './branchLabels';
import { readSize } from './flowNodeSize';
import { readSpot } from './flowNodeSpot';
import { READY, STATUS_LABELS, type FlowNodeStatus } from './flowNodeStatus';
import {
    FLOW_NODE_TYPE_DEFAULT, FLOW_NODE_TYPE_LABELS, isDisplay, readDataTypes, type FlowNodeDataTypes, type FlowNodeType,
} from './flowNodeType';

export const VALUE_TYPE_JSON_SCHEMA = 'json-schema';

const BOARD_DISPLAY_FIELDS = ['showStatuses', 'showAgents', 'showSchemaLinks'] as const;
export type BoardDisplay = Partial<Record<typeof BOARD_DISPLAY_FIELDS[number], boolean>>;

export interface DrawingNode extends LayoutFlowNode, FlowNodeDataTypes {
    title: string;
    status: FlowNodeStatus;
    workflow: string;
    agentLabel?: string;
    note?: string;
    roleKind?: 'agent' | 'human';
    enabled?: boolean;
    remainingPasses?: number;
    valueType?: string;
    onSuccess: { flowNode: string; flowNodes: string[]; mode: 'continue' | 'end' };
    branchLabels?: Record<string, string>;
}

export interface DrawingGroup { id: string; name: string }

export interface BoardDrawing extends BoardDisplay {
    flowNodes: DrawingNode[];
    workflows: DrawingGroup[];
    linkStyle: BoardLinkStyle;
}

export const isSchemaValue = (node: Pick<DrawingNode, 'type' | 'valueType'>) =>
    node.type === 'value' && node.valueType === VALUE_TYPE_JSON_SCHEMA;

/** Project the visible board explicitly. Spreading a live node here would publish its task and settings. */
export function boardMarkdown(drawing: BoardDrawing, boxes: ReadonlyMap<string, CardBox>): string {
    const { flowNodes, workflows, linkStyle } = drawing;
    const visible = new Map(flowNodes.map(node => [node.id, node]));
    const groups = new Set(flowNodes.map(node => node.workflow));
    const display: BoardDisplay = {};
    for (const key of BOARD_DISPLAY_FIELDS) {
        if (drawing[key] === false) display[key] = false;
    }
    const source = JSON.stringify({
        linkStyle,
        ...display,
        workflows: workflows.filter(group => groups.has(group.id)).map(({ id, name }) => ({ id, name })),
        flowNodes: flowNodes.map(node => {
            const { id, type, title, workflow, onSuccess, status } = node;
            const { x, y, w, h } = boxes.get(id)!;
            const next = visible.has(onSuccess.flowNode) ? onSuccess.flowNode : undefined;
            const branches = onSuccess.flowNodes.filter(target => visible.has(target));
            const input = node.inputType && visible.get(node.inputType);
            const output = node.outputType && visible.get(node.outputType);
            return {
                id, type,
                ...(type === 'note' ? { note: node.note } : { title }),
                ...(type === 'ai' && drawing.showAgents !== false && { agentLabel: node.agentLabel }),
                ...(type === 'role' && { roleKind: node.roleKind }),
                ...(type === 'kiao-ready' && { enabled: node.enabled === true }),
                ...(type === 'limiter' && { remainingPasses: node.remainingPasses }),
                ...(isSchemaValue(node) && { valueType: node.valueType }),
                ...readDataTypes(type, {
                    inputType: input && isSchemaValue(input) && input.id,
                    outputType: output && isSchemaValue(output) && output.id,
                }),
                ...(!isDisplay(type) && { status }),
                spot: { x: x - CANVAS_MARGIN, y: y - CANVAS_MARGIN },
                size: { w, h },
                workflow: workflow || undefined,
                onSuccess: next ? { flowNode: next, mode: onSuccess.mode }
                    : branches.length ? { flowNodes: branches } : undefined,
                branchLabels: readBranchLabels(node.branchLabels, type, branches),
            };
        }),
    }, null, 2);
    return ['```hybridflow', source, '```'].join('\n');
}

type Fields = Record<string, unknown>;

function fields(value: unknown, allowed: string[], where: string): Fields {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected an object in ${where}.`);
    const extra = Object.keys(value).find(key => !allowed.includes(key));
    if (extra !== undefined) throw new Error(`Remove “${extra}” from ${where}. Only drawing fields belong in a board illustration.`);
    return value as Fields;
}

function text(value: unknown, field: string): string {
    if (typeof value !== 'string') throw new Error(`Use text for ${field}.`);
    if (/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value)) {
        throw new Error(`Remove invalid XML characters from ${field}.`);
    }
    return value;
}

function identifier(value: unknown, field: string) {
    const id = text(value, field).trim();
    if (!id) throw new Error(`Give ${field} a non-empty identifier.`);
    if (/url\(/i.test(id)) throw new Error(`Use a plain identifier for ${field}.`);
    return id;
}

function unique<T extends { id: string }>(items: T[], name: string) {
    const ids = new Set<string>();
    for (const { id } of items) {
        if (ids.has(id)) throw new Error(`Duplicate ${name} “${id}”. Give each ${name} a different id.`);
        ids.add(id);
    }
    return ids;
}

function readNode(raw: unknown): DrawingNode {
    const node = fields(raw, [
        'id', 'type', 'title', 'note', 'status', 'spot', 'size', 'workflow', 'onSuccess', 'branchLabels',
        'agentLabel', 'enabled', 'remainingPasses', 'roleKind', 'valueType', 'inputType', 'outputType',
    ], 'flowNodes');
    const id = identifier(node.id, 'flow node id');
    const type = text(node.type ?? FLOW_NODE_TYPE_DEFAULT, 'type') as FlowNodeType;
    if (!Object.hasOwn(FLOW_NODE_TYPE_LABELS, type)) throw new Error(`Unknown card type on “${id}”.`);
    const status = text(node.status ?? READY, 'status') as FlowNodeStatus;
    if (!Object.hasOwn(STATUS_LABELS, status)) throw new Error(`Unknown status on “${id}”.`);
    const spot = node.spot === undefined ? null : readSpot(fields(node.spot, ['x', 'y'], 'spot'));
    const size = node.size === undefined ? null : readSize(fields(node.size, ['w', 'h'], 'size'));
    if (node.spot !== undefined && !spot) throw new Error(`Give “${id}” numeric x and y coordinates.`);
    if (node.size !== undefined && (!size || ('h' in (node.size as Fields) && !size.h))) {
        throw new Error(`Give “${id}” a positive width and optional positive height.`);
    }
    const links = fields(node.onSuccess ?? {}, ['flowNode', 'flowNodes', 'mode'], 'onSuccess');
    const branches = links.flowNodes ?? [];
    if (!Array.isArray(branches)) throw new Error(`List the successors of “${id}” in an array.`);
    const flowNodes = [...new Set(branches.map(value => identifier(value, 'successor')))];
    const flowNode = links.flowNode === undefined ? '' : identifier(links.flowNode, 'successor');
    if (flowNode && flowNodes.length) throw new Error(`Use one successor or a list on “${id}”.`);
    if (links.mode !== undefined && links.mode !== 'end' && links.mode !== 'continue') throw new Error(`Invalid arrow mode on “${id}”.`);
    if (node.enabled !== undefined && (type !== 'kiao-ready' || typeof node.enabled !== 'boolean')) {
        throw new Error('Use a boolean for enabled on a Kiao Ready event.');
    }
    if (node.remainingPasses !== undefined &&
        (typeof node.remainingPasses !== 'number' || !Number.isSafeInteger(node.remainingPasses) || node.remainingPasses < 0)) {
        throw new Error(`Use a non-negative integer for remainingPasses on “${id}”.`);
    }
    if (node.roleKind !== undefined && node.roleKind !== 'agent' && node.roleKind !== 'human') {
        throw new Error(`Choose agent or human for roleKind on “${id}”.`);
    }
    if (node.agentLabel !== undefined && type !== 'ai') throw new Error('Use agentLabel only on an AI card.');
    if (node.branchLabels !== undefined) {
        const labels = fields(node.branchLabels, flowNodes, 'branchLabels');
        for (const label of Object.values(labels)) text(label, 'branch label');
    }
    return {
        id, type, status, spot, size, title: text(node.title ?? '', 'title'), note: text(node.note ?? '', 'note'),
        workflow: text(node.workflow ?? '', 'workflow'),
        agentLabel: node.agentLabel === undefined ? undefined : text(node.agentLabel, 'agentLabel'),
        onSuccess: { flowNode, flowNodes, mode: links.mode ?? (type === 'ai' && flowNode ? 'continue' : 'end') },
        branchLabels: readBranchLabels(node.branchLabels, type, flowNodes),
        ...(type === 'kiao-ready' && { enabled: node.enabled === true }),
        remainingPasses: node.remainingPasses ?? 1, roleKind: node.roleKind ?? 'human',
        ...readDataTypes(type, {
            inputType: text(node.inputType ?? '', 'inputType'), outputType: text(node.outputType ?? '', 'outputType'),
        }),
        valueType: text(node.valueType ?? '', 'valueType'),
    };
}

export function readDrawing(source: string): BoardDrawing {
    let parsed: unknown;
    try { parsed = JSON.parse(source); }
    catch (error) { throw new Error(`Check the Hybridflow JSON. ${(error as Error).message}`); }
    const board = fields(parsed, ['linkStyle', 'flowNodes', 'workflows', ...BOARD_DISPLAY_FIELDS], 'the board');
    const display: BoardDisplay = {};
    for (const key of BOARD_DISPLAY_FIELDS) {
        const value = board[key];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') throw new Error(`Use true or false for ${key}.`);
        display[key] = value;
    }
    const linkStyle = board.linkStyle ?? DEFAULT_LINK_STYLE;
    if (!isBoardLinkStyle(linkStyle)) throw new Error('Choose curves, lanes or straight for linkStyle.');
    const groups = board.workflows ?? [];
    if (!Array.isArray(groups)) throw new Error('List workflows in an array.');
    const workflows = groups.map(raw => {
        const group = fields(raw, ['id', 'name'], 'workflows');
        return { id: identifier(group.id, 'workflow id'), name: text(group.name ?? '', 'workflow name') };
    });
    if (!Array.isArray(board.flowNodes) || !board.flowNodes.length) throw new Error('Add at least one card to flowNodes.');
    const flowNodes = board.flowNodes.map(readNode);
    const ids = unique(flowNodes, 'card');
    const groupIds = unique(workflows, 'workflow');
    for (const { id, workflow, onSuccess, inputType, outputType } of flowNodes) {
        if (workflow && !groupIds.has(workflow)) throw new Error(`Unknown workflow “${workflow}” on “${id}”.`);
        for (const next of [onSuccess.flowNode, ...onSuccess.flowNodes, inputType, outputType]) {
            if (next && !ids.has(next)) throw new Error(`Card “${id}” refers to missing card “${next}”.`);
        }
    }
    return { flowNodes, workflows, linkStyle, ...display };
}
