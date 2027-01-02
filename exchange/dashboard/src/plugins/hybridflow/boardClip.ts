/** Portable JSON clipboard format: accept current and legacy wrappers, bare nodes and arrays. */

import { newId, readAssignee, readComplexity, readCriteria, readTags, FlowNode, Workflow, writeFlowNode } from './boardContent';
import { newFlowNodeDto } from './boardWrites';
import { readDuration, readSchedule } from './flowNodeSchedule';
import { readCall } from './flowNodeCall';
import { readHarnessUsage } from './flowNodeHarnessUsage';
import { readLimiter } from './flowNodeLimiter';
import { readExecutionFields } from './flowNodeSystemScript';
import { readRole } from './flowNodeRole';
import { isAgentId, readSettings } from './flowNodeSettings';
import { readNodeStatus, readRepeatable } from './flowNodeStatus';
import { readSize, readBranchLabels, readDataTypes } from '@kiao-dashboard-kit/board-drawing';
import { readSuccess, successFor, FlowNodeSuccess } from './flowNodeSuccess';
import { hasRoutes, isDisplay, isRetiredFlowNodeType, isTask, readEventOptions, readType } from './flowNodeType';
import { readRoutes } from './flowNodeRoutes';
import { readValueType, schemaCardPresentation, VALUE_TYPE_JSON_SCHEMA } from './valueType';

export const FLOW_NODE_CLIP_KIND = 'kiao-flow-node';
export const FLOW_NODES_CLIP_KIND = 'kiao-flow-nodes';
const WORKFLOW_CLIP_KIND = 'kiao-workflow';
export const CLIP_VERSION = 1;

/** Legacy kinds remain readable but are never written. */
const LEGACY_FLOW_NODE_CLIP_KIND = 'kiao-workflow-flow-node';
const LEGACY_FLOW_NODES_CLIP_KIND = 'kiao-workflow-flow-nodes';

const clipFlowNode = (flowNode: FlowNode): unknown => writeFlowNode({ ...flowNode, chat: '', secondaryChats: undefined });

export const flowNodeClipText = (flowNode: FlowNode): string =>
    JSON.stringify({ kind: FLOW_NODE_CLIP_KIND, version: CLIP_VERSION, flowNode: clipFlowNode(flowNode) }, null, 2);

/** Keep the singular wrapper for one node so older instances can paste it. */
export const flowNodesClipText = (flowNodes: FlowNode[]): string => (
    flowNodes.length === 1
        ? flowNodeClipText(flowNodes[0])
        : JSON.stringify(
            { kind: FLOW_NODES_CLIP_KIND, version: CLIP_VERSION, flowNodes: flowNodes.map(clipFlowNode) },
            null,
            2,
        )
);

export const workflowClipText = (workflow: Workflow, flowNodes: FlowNode[]): string => JSON.stringify({
    kind: WORKFLOW_CLIP_KIND,
    version: CLIP_VERSION,
    workflow: {
        name: workflow.name, description: workflow.description, values: workflow.values, valuesType: workflow.valuesType,
        workflowFolder: workflow.workflowFolder, files: workflow.files,
    },
    flowNodes: flowNodes.filter(node => !node.archived && node.workflow === workflow.id).map(node => {
        const dto = newFlowNodeDto(node);
        delete dto.chat;
        delete dto.secondaryChats;
        delete dto.workflow;
        delete dto.remainingPasses;
        return dto;
    }),
}, null, 2);

/** Destination-store agent ids; omitted ids are treated as foreign. */
export type KnownAgents = ReadonlySet<string>;

const NO_AGENTS: KnownAgents = new Set<string>();

/** Destination-store runner ids; unknown pins are cleared. */
export type KnownRunners = ReadonlySet<string>;

const NO_RUNNERS: KnownRunners = new Set<string>();

export const clipObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

const parse = (text: string): unknown => {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
};

const objects = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : [])
    .map(clipObject)
    .filter((entry): entry is Record<string, unknown> => entry !== null && entry.archived !== true && !isRetiredFlowNodeType(entry.type));

export type BoardClip =
    | { kind: 'workflow'; clipboard: Record<string, unknown> }
    | { kind: 'nodes'; flowNodes: Record<string, unknown>[] };

export const readBoardClip = (text: string): BoardClip | null => {
    const parsed = parse(text);
    if (Array.isArray(parsed)) return { kind: 'nodes', flowNodes: objects(parsed) };
    const held = clipObject(parsed);
    if (!held) return null;

    // The store validates the workflow envelope and its members together.
    if (held.kind === WORKFLOW_CLIP_KIND) {
        if (Array.isArray(held.flowNodes)) held.flowNodes = held.flowNodes.filter(node => clipObject(node)?.archived !== true);
        return { kind: 'workflow', clipboard: held };
    }
    if (held.kind === FLOW_NODES_CLIP_KIND || held.kind === LEGACY_FLOW_NODES_CLIP_KIND) {
        return { kind: 'nodes', flowNodes: objects(held.flowNodes) };
    }
    if (held.kind === FLOW_NODE_CLIP_KIND || held.kind === LEGACY_FLOW_NODE_CLIP_KIND) {
        const wrapped = clipObject(held.flowNode);
        return wrapped && wrapped.archived !== true && !isRetiredFlowNodeType(wrapped.type) ? { kind: 'nodes', flowNodes: [wrapped] } : null;
    }
    if (held.kind !== undefined || Array.isArray(held.flowNodes)) return null;
    return typeof held.title === 'string' && held.archived !== true && !isRetiredFlowNodeType(held.type) ? { kind: 'nodes', flowNodes: [held] } : null;
};

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

const flowNodeFrom = (raw: Record<string, unknown>, agents: KnownAgents, runners: KnownRunners): FlowNode => {
    const settings = readSettings(raw.settings);
    // Infer types for older or handwritten nodes without an explicit type.
    const type = readType(raw.type, settings);
    const onSuccess = successFor(readSuccess(raw.onSuccess), type);
    const duration = readDuration(raw.duration);

    if (settings.agent && isAgentId(settings.agent) && !agents.has(settings.agent)) {
        delete settings.agent;
        delete settings.harness;
        delete settings.profileId;
        delete settings.model;
    }

    const missingRunner = !!settings.runner && !runners.has(settings.runner);
    if (missingRunner) delete settings.runner;
    return {
        id: newId(),
        title: type === 'note' ? '' : str(raw.title),
        type,
        note: type === 'note' ? str(raw.note) : '',
        value: type === 'value' && raw.value !== undefined ? raw.value : {},
        valueType: type === 'value' ? readValueType(raw.valueType) : '',
        ...schemaCardPresentation(raw),
        tags: isDisplay(type) ? [] : readTags(raw.tags),
        ...readRole(type, raw),
        ...readDataTypes(type, raw),
        body: str(raw.body),
        ...readAssignee(type, raw.assignee),
        multiPartTemplate: isTask(type) && raw.multiPartTemplate === true,

        criteria: isTask(type) ? readCriteria(raw.criteria) : [],
        complexity: isTask(type) ? readComplexity(raw.complexity) : null,
        settings,
        at: readSchedule(raw.at),
        ...(duration ? { duration } : {}),
        ...readCall(type, raw.call),
        ...readHarnessUsage(type, raw.harnessUsage),
        ...readEventOptions(type, raw, missingRunner),
        ...readExecutionFields(type, raw),
        ...(type === 'limiter' ? readLimiter(raw) : {}),
        spot: null,
        size: readSize(raw.size),
        status: readNodeStatus(type, raw.status),
        repeatable: readRepeatable(type, raw.repeatable),

        archived: false,
        // Conversations are instance-local and must not be shared by a duplicate.
        chat: '',
        onSuccess,
        ...(hasRoutes(type) ? { routes: readRoutes(raw.routes, onSuccess.flowNodes) } : {}),

        workflow: '',
    };
};

const remap = ({ type, onSuccess }: FlowNode, minted: Map<string, string>): FlowNodeSuccess => {
    const flowNodes: string[] = [];
    for (const branch of onSuccess.flowNodes) {
        const target = minted.get(branch);
        if (target) flowNodes.push(target);
        else if (type === 'limiter') break;
    }
    return { ...onSuccess, flowNode: minted.get(onSuccess.flowNode) ?? '', flowNodes };
};

/** Mint ids, remap internal references and validate settings against the destination. */
export const preparePastedFlowNodes = (
    entries: Record<string, unknown>[], agents: KnownAgents = NO_AGENTS, runners: KnownRunners = NO_RUNNERS,
): FlowNode[] => {
    const source = entries.filter(entry => entry.archived !== true);
    const flowNodes = source.map(raw => flowNodeFrom(raw, agents, runners));
    const minted = new Map(source
        .map((flowNode, index): [string, string] => [str(flowNode.id), flowNodes[index].id])
        .filter(([old]) => old !== ''));
    return flowNodes.map((flowNode, index) => {
        const onSuccess = remap(flowNode, minted);
        const labeledBranches = onSuccess.flowNodes.length ? flowNode.onSuccess.flowNodes : [];
        return {
            ...flowNode,
            onSuccess,
            ...(flowNode.call?.startId && {
                call: { ...flowNode.call, startId: minted.get(flowNode.call.startId) ?? flowNode.call.startId },
            }),
            branchLabels: readBranchLabels(source[index].branchLabels, flowNode.type, labeledBranches, minted),
            ...(flowNode.routes ? {
                routes: flowNode.routes.flatMap(route => {
                    const target = minted.get(route.flowNode);
                    return target ? [{ ...route, flowNode: target }] : [];
                }),
            } : {}),
            inputType: flowNode.inputType ? minted.get(flowNode.inputType) ?? '' : undefined,
            outputType: flowNode.outputType ? minted.get(flowNode.outputType) ?? '' : undefined,
            valueType: flowNode.valueType === '' || flowNode.valueType === VALUE_TYPE_JSON_SCHEMA
                ? flowNode.valueType
                : (minted.get(flowNode.valueType) ?? ''),
        };
    });
};
