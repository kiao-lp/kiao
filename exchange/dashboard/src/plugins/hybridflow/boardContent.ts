/** Board codec: tolerate hand-written, generated and pasted content on read; write only supported. */

import { hasSchedule, readSchedule, readDuration, readRecurrence } from './flowNodeSchedule';
import { readRole, type RoleFields } from './flowNodeRole';
import { readCall, type CallFields } from './flowNodeCall';
import { readHarnessUsage, type HarnessUsageFields, isUsagePercent, isUsageWindow } from './flowNodeHarnessUsage';
import { LIMITER_BRANCHES, readLimiter } from './flowNodeLimiter';
import { isScriptTimeout, readExecutionFields, type SystemScriptFields } from './flowNodeSystemScript';
import { activeSuccess, archivedIds, predecessors } from './flowConnections';
import { missingPlaySettings, noSettings, readSettings, FlowNodeSettings } from './flowNodeSettings';
import { readSpot, FlowNodeSpot, writeSpot, FlowNodeSize, readSize, writeSize, readBranchLabels, readDataTypes, type FlowNodeDataTypes } from '@kiao-dashboard-kit/board-drawing';
import { hasCompleted, readNodeStatus, readRepeatable, READY, FlowNodeStatus } from './flowNodeStatus';
import {
    noSuccess, readSuccess, saysSuccess, successFor, FlowNodeSuccess, writeSuccess,
} from './flowNodeSuccess';
import { hasRoutes, isDisplay, isManualTask, isRetiredFlowNodeType, isTask, readEventOptions, readType, saysType, FlowNodeType, PARALLEL_GATEWAY } from './flowNodeType';
import { readRoutes } from './flowNodeRoutes';
import type { FlowNodeRoute, Workflow } from './service/types';
import type { CardTestDefinition } from 'kiao-worker';
import { readValueType, schemaCardPresentation } from './valueType';

/** Criterion IDs preserve editor identity across rewrites; only the text enters the prompt. */
export interface SuccessCriterion {
    id: string;
    text: string;
}

/** Ordered estimation choices, not measurements. */
export const COMPLEXITIES = [1, 2, 3, 5, 8, 13, 21] as const;

/** Optional task estimate; never included in the prompt. */
export type TaskComplexity = number | null;

export interface FlowNode extends RoleFields, SystemScriptFields, CallFields, HarnessUsageFields, FlowNodeDataTypes {
    tests?: CardTestDefinition[];
    id: string;
    revision?: number;
    title: string;

    type: FlowNodeType;
    note: string;
    value: unknown;
    valueType: string;
    uiSchema?: Record<string, unknown>;
    output?: unknown;
    routes?: FlowNodeRoute[];
    branchLabels?: Record<string, string>;
    enabled?: boolean;
    deleteWorkflowFolder?: boolean;
    maxPasses?: number;
    remainingPasses?: number;

    tags: string[];

    body: string;
    assignee?: string;
    multiPartTemplate: boolean;
    /** Task-only criteria, included in the prompt when present. */
    criteria: SuccessCriterion[];
    /** Task-only estimate. */
    complexity: TaskComplexity;
    /** AI uses all settings. Manual tasks use the folder. */
    settings: FlowNodeSettings;
    at: string;
    scheduleActive?: boolean;

    duration?: string;
    spot: FlowNodeSpot | null;
    /** Resized dimensions; absent height keeps the natural one. */
    size: FlowNodeSize | null;
    status: FlowNodeStatus;
    repeatable: boolean;
    completion?: number;
    run?: string;
    /** Hidden everywhere without being deleted. */
    archived: boolean;

    chat: string;
    secondaryChats?: string[];
    executionChat?: string;

    onSuccess: FlowNodeSuccess;

    workflow: string;
}

export type { Workflow } from './service/types';

export interface BoardContent {
    flowNodes: FlowNode[];
    workflows: Workflow[];
}

/** UUIDs avoid collisions when pasting across instances. */
export const newId = (): string => crypto.randomUUID();

/** Infer AI from a named agent, otherwise Human. */
export const newFlowNode = (
    title: string,
    body = '',
    settings: FlowNodeSettings = {},
    onSuccess: FlowNodeSuccess = noSuccess(),
    criteria: SuccessCriterion[] = [],
    complexity: TaskComplexity = null,
): FlowNode => ({
    id: newId(), title: title.trim(), type: readType(undefined, settings), note: '', value: {}, valueType: '', tags: [], body,
    multiPartTemplate: false, criteria, complexity,
    settings, at: '', spot: null, size: null, status: READY, repeatable: false, archived: false, chat: '', onSuccess,
    workflow: '',
});

export const newCriterion = (text = ''): SuccessCriterion => ({ id: newId(), text });

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export const readAssignee = (type: FlowNodeType, raw: unknown): { assignee?: string } => {
    const assignee = isManualTask(type) ? text(raw).trim() : '';
    return assignee ? { assignee } : {};
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Normalize whitespace and deduplicate case-insensitively, retaining first spelling and order. */
export const readTags = (raw: unknown): string[] => {
    if (!Array.isArray(raw)) return [];
    const tags: string[] = [];
    for (const entry of raw) {
        if (typeof entry !== 'string') continue;
        const label = entry.trim().replace(/\s+/g, ' ');
        if (!label || tags.some(held => held.toLowerCase() === label.toLowerCase())) continue;
        tags.push(label);
    }
    return tags;
};

/** Skip malformed or blank criteria; retain order and IDs for editing. */
export const readCriteria = (raw: unknown): SuccessCriterion[] => {
    const out: SuccessCriterion[] = [];
    for (const entry of list(raw)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const said = entry as Record<string, unknown>;
        const criterionText = typeof said.text === 'string' ? said.text.trim() : '';
        if (!criterionText) continue;
        out.push({
            id: typeof said.id === 'string' ? said.id.trim() : '',
            text: criterionText,
        });
    }
    return out;
};

export const readComplexity = (raw: unknown): TaskComplexity =>
    typeof raw === 'number' && (COMPLEXITIES as readonly number[]).includes(raw) ? raw : null;

export const readFlowNode = (raw: unknown): FlowNode | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const source = raw as Record<string, unknown>;
    if (isRetiredFlowNodeType(source.type)) return null;
    const settings = readSettings(source.settings);
    const type = readType(source.type, settings);
    const task = isTask(type);
    const chat = text(source.chat).trim();
    const onSuccess = successFor(readSuccess(source.onSuccess), type);
    const at = readSchedule(source.at);
    return {
        id: text(source.id) || newId(),
        ...(typeof source.revision === 'number' ? { revision: source.revision } : {}),
        title: type === 'note' ? '' : text(source.title),
        type,
        note: type === 'note' ? text(source.note) : '',
        value: type === 'value' && source.value !== undefined ? source.value : {},
        valueType: type === 'value' ? readValueType(source.valueType) : '',
        ...schemaCardPresentation(source),
        ...readDataTypes(type, source),
        ...(Object.hasOwn(source, 'output') ? { output: source.output } : {}),
        tags: isDisplay(type) ? [] : readTags(source.tags),
        ...readRole(type, source),
        body: text(source.body),
        ...readAssignee(type, source.assignee),
        multiPartTemplate: task && source.multiPartTemplate === true,
        criteria: task ? readCriteria(source.criteria) : [],
        complexity: task ? readComplexity(source.complexity) : null,
        settings,
        at,
        ...(type === 'scheduler' && text(source.run) && readRecurrence(at) ? { scheduleActive: true } : {}),
        ...(readDuration(source.duration) ? { duration: readDuration(source.duration) } : {}),
        ...readCall(type, source.call),
        ...readHarnessUsage(type, source.harnessUsage),
        ...readEventOptions(type, source),
        ...readExecutionFields(type, source),
        ...((type === 'ai' || type === 'system-script') && Array.isArray(source.tests) ? { tests: source.tests } : {}),
        ...(type === 'limiter' ? readLimiter(source) : {}),
        spot: readSpot(source.spot),
        size: readSize(source.size),
        status: readNodeStatus(type, source.status),
        repeatable: readRepeatable(type, source.repeatable),
        ...(typeof source.completion === 'number' ? { completion: source.completion } : {}),
        ...(text(source.run) ? { run: text(source.run) } : {}),
        archived: (source as Record<string, unknown>).archived === true,
        chat,
        ...(type === 'ai' && text(source.executionChat) ? { executionChat: text(source.executionChat) } : {}),
        ...(task && Array.isArray(source.secondaryChats) ? {
            secondaryChats: [...new Set(source.secondaryChats.map(text).map(id => id.trim()).filter(id => id && id !== chat))],
        } : {}),

        onSuccess,
        branchLabels: readBranchLabels(source.branchLabels, type, onSuccess.flowNodes),
        ...(hasRoutes(type) ? { routes: readRoutes(source.routes, onSuccess.flowNodes) } : {}),
        workflow: text(source.workflow).trim(),
    };
};

const readFlowNodes = (raw: unknown): FlowNode[] =>
    list(raw).map(readFlowNode).filter((flowNode): flowNode is FlowNode => flowNode !== null);

const readWorkflow = (raw: unknown): Workflow | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const source = raw as Record<string, unknown>;
    const values = source.values;
    const valuesType = text(source.valuesType).trim();
    const workflowFolder = text(source.workflowFolder);
    const files = list(source.files).filter((file): file is string => typeof file === 'string' && file !== '');
    return {
        id: text(source.id) || newId(),
        name: text(source.name),
        ...(typeof source.revision === 'number' ? { revision: source.revision } : {}),
        ...(text(source.description) ? { description: text(source.description) } : {}),
        ...(workflowFolder ? { workflowFolder } : {}),
        ...(files.length ? { files } : {}),
        ...(valuesType ? { valuesType } : {}),
        ...(values && typeof values === 'object' && !Array.isArray(values) && Object.keys(values).length > 0
            ? { values: values as Record<string, unknown> }
            : {}),
    };
};

const readWorkflows = (raw: unknown): Workflow[] =>
    list(raw).map(readWorkflow).filter((workflow): workflow is Workflow => workflow !== null);

export const readBoardContent = (raw: unknown): BoardContent => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { flowNodes: [], workflows: [] };
    }
    const source = raw as Record<string, unknown>;
    return {
        flowNodes: readFlowNodes(source.flowNodes),
        workflows: readWorkflows(source.workflows),
    };
};

export const writeBoardContent = (content: BoardContent): unknown => ({
    flowNodes: content.flowNodes.map(writeFlowNode),
    ...(content.workflows.length
        ? { workflows: content.workflows.map(({ revision, ...workflow }) => workflow) }
        : {}),
});

export const writeFlowNode = (flowNode: FlowNode): unknown => ({
    id: flowNode.id,
    title: flowNode.type === 'note' ? '' : flowNode.title,
    ...(saysType(flowNode.type) || flowNode.assignee ? { type: flowNode.type } : {}),
    ...(flowNode.type === 'note' && flowNode.note ? { note: flowNode.note } : {}),
    ...(flowNode.type === 'value' ? { value: flowNode.value === undefined ? {} : flowNode.value } : {}),
    ...schemaCardPresentation(flowNode),
    ...(flowNode.type === 'value' && flowNode.valueType ? { valueType: flowNode.valueType } : {}),
    ...(flowNode.type === 'role' ? {
        roleId: flowNode.roleId ?? '', roleKind: flowNode.roleKind ?? 'human',
        people: flowNode.people ?? [], description: flowNode.description || undefined,
    } : {}),
    ...(!isDisplay(flowNode.type) && flowNode.tags.length ? { tags: [...flowNode.tags] } : {}),
    ...readDataTypes(flowNode.type, flowNode),
    ...(flowNode.output !== undefined ? { output: flowNode.output } : {}),
    ...(hasRoutes(flowNode.type) && flowNode.routes?.length ? { routes: flowNode.routes } : {}),
    ...(flowNode.branchLabels ? { branchLabels: flowNode.branchLabels } : {}),
    ...(flowNode.body ? { body: flowNode.body } : {}),
    ...(isManualTask(flowNode.type) && flowNode.assignee ? { assignee: flowNode.assignee } : {}),
    ...(flowNode.multiPartTemplate ? { multiPartTemplate: true } : {}),
    ...(flowNode.criteria.length ? { criteria: flowNode.criteria.map(criterion => ({ ...criterion })) } : {}),
    ...(flowNode.complexity ? { complexity: flowNode.complexity } : {}),
    ...(noSettings(flowNode.settings) ? {} : { settings: { ...flowNode.settings } }),
    ...(flowNode.at ? { at: flowNode.at } : {}),
    ...(flowNode.duration ? { duration: flowNode.duration } : {}),
    ...readCall(flowNode.type, flowNode.call),
    ...readHarnessUsage(flowNode.type, flowNode.harnessUsage),
    ...readEventOptions(flowNode.type, flowNode),
    ...readExecutionFields(flowNode.type, flowNode),
    ...(flowNode.tests?.length ? { tests: flowNode.tests } : {}),
    ...(flowNode.type === 'limiter' ? readLimiter(flowNode) : {}),
    ...(flowNode.spot ? { spot: writeSpot(flowNode.spot) } : {}),
    ...(flowNode.size ? { size: writeSize(flowNode.size) } : {}),
    ...(flowNode.status === READY ? {} : { status: flowNode.status }),
    ...(flowNode.repeatable ? { repeatable: true } : {}),
    ...(flowNode.archived ? { archived: true } : {}),
    ...(flowNode.chat ? { chat: flowNode.chat } : {}),
    ...(flowNode.secondaryChats?.length ? { secondaryChats: flowNode.secondaryChats } : {}),
    ...(saysSuccess(flowNode.onSuccess) ? { onSuccess: writeSuccess(flowNode.onSuccess) } : {}),
    ...(flowNode.workflow ? { workflow: flowNode.workflow } : {}),
});

/** Use the description, falling back to the title, then append criteria. */
export const flowNodePrompt = (flowNode: FlowNode): string => {
    const base = flowNode.body.trim() || flowNode.title.trim();
    const lines = flowNode.criteria.map(criterion => criterion.text.trim()).filter(line => line !== '');
    if (lines.length === 0) return base;
    const criteria = `Success criteria:\n- ${lines.join('\n- ')}`;
    return base ? `${base}\n\n${criteria}` : criteria;
};

/** Empty prompts disable Play and stop chains. */
export const hasPrompt = (flowNode: FlowNode): boolean => flowNodePrompt(flowNode) !== '';

interface FlowNodeConfigurationIssue {
    label: string;
    description: string;
}

/** Configuration requirements shown by the board's incomplete marker. */
export const flowNodeConfigurationIssues = (
    flowNode: FlowNode,
    content?: Pick<BoardContent, 'flowNodes'> | null,
): FlowNodeConfigurationIssue[] => {
    switch (flowNode.type) {
        case 'ai':
            return missingPlaySettings(flowNode.settings).map(label => ({ label, description: 'is required.' }));
        case 'scheduler':
            return hasSchedule(flowNode.at, flowNode.duration) ? [] : [
                { label: 'Schedule', description: 'needs a duration, date and time or recurring schedule.' },
            ];
        case 'call': return flowNode.call?.startId ? [] : [
            { label: 'Start event', description: 'is required.' },
        ];
        case 'harness-usage': {
            const { harness, windowMinutes, operator, percent } = flowNode.harnessUsage ?? {};
            const fields = {
                Harness: !!harness?.trim(), Limit: isUsageWindow(windowMinutes),
                Comparison: operator === '>=' || operator === '<=', Percentage: isUsagePercent(percent),
            };
            return Object.entries(fields).filter(([, valid]) => !valid).map(([label]) => ({ label, description: 'is required.' }));
        }
        case 'limiter': {
            const successors = content ? activeSuccess(flowNode, archivedIds(content.flowNodes)).flowNodes
                : flowNode.onSuccess.flowNodes;
            const issues: FlowNodeConfigurationIssue[] = [];
            if (successors.length > LIMITER_BRANCHES.length) {
                issues.push({ label: 'Limiter', description: 'allows at most two successors.' });
            }
            if (!successors[0]) {
                issues.push({ label: LIMITER_BRANCHES[0], description: 'branch needs a successor.' });
            }
            for (const [index, label] of LIMITER_BRANCHES.entries()) {
                const successor = successors[index];
                if (successor && content && !content.flowNodes.some(node => node.id === successor && !node.archived)) {
                    issues.push({ label, description: 'branch links to an unavailable node.' });
                }
            }
            return issues;
        }
        default: return [];
    }
};

/**
 * Configuration eligibility. Status and prompt availability are checked separately.
 */
export const isRunnable = (flowNode: FlowNode, content?: (Pick<BoardContent, 'flowNodes'> & Partial<Pick<BoardContent, 'workflows'>>) | null): boolean => {
    if (flowNode.archived) return false;
    switch (flowNode.type) {
        case 'ai':
        case 'scheduler':
        case 'call':
        case 'harness-usage':
        case 'limiter': return flowNodeConfigurationIssues(flowNode, content).length === 0;
        case 'system-script': return !!flowNode.script?.trim() && isScriptTimeout(flowNode.timeoutSeconds);
        case 'kiao-ready': return flowNode.enabled === true;
        case 'start':
        case 'end':
        case 'shutdown':
        case PARALLEL_GATEWAY:
        case 'exclusive-gateway': return true;
        default: return false;
    }
};

/** AI tasks require a nonempty prompt. */
export const hasWork = (flowNode: FlowNode): boolean => flowNode.type !== 'ai' || hasPrompt(flowNode);

/** Match the runner's input, including board order and empty slots at joins. */
export const flowNodeInput = (content: Pick<BoardContent, 'flowNodes'>, flowNode: FlowNode): unknown => {
    if (flowNode.archived) return undefined;
    const outputs = predecessors(content.flowNodes, flowNode.id)
        .filter(node => node.id !== flowNode.id)
        .map(node => hasCompleted(node) ? node.output : undefined);
    if (outputs.every(output => output === undefined)) return undefined;
    return outputs.length === 1 ? outputs[0] : outputs.map(output => output ?? null);
};
