import * as ops from './boardOps';
import type { BoardEvents } from './interactive/boardEvents';
import {
    NewFlowNodeDto,
    SuccessDto, FlowNodePatchDto, HybridflowClient, HybridflowError,
} from './service';
import { FlowNodeEdit } from './boardOps';
import { schemaCardPresentation } from './valueType';
import { readCall } from './flowNodeCall';
import { readHarnessUsage } from './flowNodeHarnessUsage';
import { readLimiter } from './flowNodeLimiter';
import { readExecutionFields } from './flowNodeSystemScript';
import { saysSuccess, FlowNodeSuccess } from './flowNodeSuccess';
import { hasRoutes, isDisplay, isManualTask, readEventOptions } from './flowNodeType';
import { readDataTypes, writeSize } from '@kiao-dashboard-kit/board-drawing';
import { BoardContent, FlowNode, Workflow } from './boardContent';

/** The calls that make each board gesture true. */

/** What follows a flow node, as the service is told it. */
const successDto = (success: FlowNodeSuccess): SuccessDto => ({
    flowNode: success.flowNode || undefined,
    flowNodes: success.flowNodes.length ? [...success.flowNodes] : undefined,
    mode: success.mode,
    compact: success.compact || undefined,
});

/** Build the create request for a flow node. */
export const newFlowNodeDto = (flowNode: FlowNode): NewFlowNodeDto => ({
    id: flowNode.id,
    title: flowNode.type === 'note' ? '' : flowNode.title,
    type: flowNode.type,
    note: flowNode.type === 'note' ? (flowNode.note || undefined) : undefined,
    value: flowNode.type === 'value' ? flowNode.value : undefined,
    ...schemaCardPresentation(flowNode),
    valueType: flowNode.type === 'value' && flowNode.valueType ? flowNode.valueType : undefined,
    ...(flowNode.type === 'role' ? {
        roleId: flowNode.roleId, roleKind: flowNode.roleKind, people: flowNode.people, description: flowNode.description,
    } : {}),
    tags: !isDisplay(flowNode.type) && flowNode.tags.length ? flowNode.tags : undefined,
    ...readDataTypes(flowNode.type, flowNode),
    routes: hasRoutes(flowNode.type) ? flowNode.routes : undefined,
    branchLabels: flowNode.branchLabels,
    body: flowNode.body || undefined,
    assignee: isManualTask(flowNode.type) ? flowNode.assignee || undefined : undefined,
    multiPartTemplate: flowNode.multiPartTemplate || undefined,
    criteria: flowNode.criteria.length ? flowNode.criteria.map(criterion => ({ ...criterion })) : undefined,
    complexity: flowNode.complexity ?? undefined,
    settings: Object.keys(flowNode.settings).length ? { ...flowNode.settings } : undefined,
    at: flowNode.at || undefined,
    duration: flowNode.duration || undefined,
    ...readCall(flowNode.type, flowNode.call),
    ...readHarnessUsage(flowNode.type, flowNode.harnessUsage),
    ...readEventOptions(flowNode.type, flowNode),
    ...readExecutionFields(flowNode.type, flowNode),
    tests: flowNode.tests?.length ? flowNode.tests : undefined,
    ...(flowNode.type === 'limiter' ? readLimiter(flowNode) : {}),
    spot: flowNode.spot ? { x: flowNode.spot.x, y: flowNode.spot.y } : undefined,
    size: flowNode.size ? writeSize(flowNode.size) : undefined,
    status: flowNode.status,
    repeatable: flowNode.repeatable || undefined,
    archived: flowNode.archived || undefined,
    chat: flowNode.chat || undefined,
    secondaryChats: flowNode.secondaryChats?.length ? flowNode.secondaryChats : undefined,
    // The service defers validation so a pasted node can link to another in the same batch.
    onSuccess: saysSuccess(flowNode.onSuccess) ? successDto(flowNode.onSuccess) : undefined,
    workflow: flowNode.workflow || undefined,
});

/** An edit from the panel, as the patch that writes exactly the fields it names. */
export const patchOf = (edit: FlowNodeEdit): FlowNodePatchDto => {
    const patch: FlowNodePatchDto = {};
    if (edit.title !== undefined) patch.title = edit.title;
    if (edit.note !== undefined) patch.note = edit.note;
    if (edit.value !== undefined) patch.value = edit.value;
    if (edit.uiSchema !== undefined) patch.uiSchema = edit.uiSchema;
    if (edit.valueType !== undefined) patch.valueType = edit.valueType;
    if (edit.roleId !== undefined) patch.roleId = edit.roleId;
    if (edit.roleKind !== undefined) patch.roleKind = edit.roleKind;
    if (edit.people !== undefined) patch.people = [...edit.people];
    if (edit.description !== undefined) patch.description = edit.description;
    if (edit.inputType !== undefined) patch.inputType = edit.inputType;
    if (edit.outputType !== undefined) patch.outputType = edit.outputType;
    if (edit.output !== undefined) patch.output = edit.output;
    if (edit.routes !== undefined) patch.routes = edit.routes;
    if (edit.branchLabels !== undefined) patch.branchLabels = edit.branchLabels;
    if (edit.type !== undefined) patch.type = edit.type;
    if (edit.tags !== undefined) patch.tags = edit.tags;
    if (edit.body !== undefined) patch.body = edit.body;
    if (edit.assignee !== undefined) patch.assignee = edit.assignee;
    if (edit.multiPartTemplate !== undefined) patch.multiPartTemplate = edit.multiPartTemplate;
    if (edit.criteria !== undefined) patch.criteria = edit.criteria.map(criterion => ({ ...criterion }));
    // A complexity of null is one taken off, which an absent field cannot say.
    if (edit.complexity !== undefined) {
        if (edit.complexity === null) patch.clearComplexity = true;
        else patch.complexity = edit.complexity;
    }
    if (edit.settings !== undefined) patch.settings = { ...edit.settings };
    if (edit.at !== undefined) patch.at = edit.at;
    if (edit.duration !== undefined) patch.duration = edit.duration;
    if (edit.call !== undefined) patch.call = edit.call;
    if (edit.harnessUsage !== undefined) patch.harnessUsage = edit.harnessUsage;
    if (edit.enabled !== undefined) patch.enabled = edit.enabled;
    if (edit.deleteWorkflowFolder !== undefined) patch.deleteWorkflowFolder = edit.deleteWorkflowFolder;
    if (edit.scriptType !== undefined) patch.scriptType = edit.scriptType;
    if (edit.script !== undefined) patch.script = edit.script;
    if (edit.workingFolder !== undefined) patch.workingFolder = edit.workingFolder;
    if (edit.timeoutSeconds !== undefined) patch.timeoutSeconds = edit.timeoutSeconds;
    if (edit.containerProfile !== undefined) patch.containerProfile = edit.containerProfile;
    if (edit.environment !== undefined) patch.environment = edit.environment;
    if (edit.tests !== undefined) patch.tests = edit.tests;
    if (edit.maxPasses !== undefined) patch.maxPasses = edit.maxPasses;
    if (edit.resetPasses) patch.resetPasses = true;
    if (edit.status !== undefined) patch.status = edit.status;
    if (edit.repeatable !== undefined) patch.repeatable = edit.repeatable;
    if (edit.archived !== undefined) patch.archived = edit.archived;
    if (edit.chat !== undefined) patch.chat = edit.chat;
    if (edit.onSuccess !== undefined) patch.onSuccess = successDto(edit.onSuccess);
    // A null spot clears the saved position. An omitted spot leaves it alone.
    if (edit.spot !== undefined) {
        if (edit.spot === null) patch.clearSpot = true;
        else patch.spot = { x: edit.spot.x, y: edit.spot.y };
    }
    if (edit.size !== undefined && edit.size !== null) patch.size = writeSize(edit.size);

    if (edit.workflow !== undefined) patch.workflow = edit.workflow;
    return patch;
};

/** Create a batch of flow nodes in one request. */
export const writeCreate = (flowNodes: FlowNode[]) =>
    (client: HybridflowClient, handle: string, _before: BoardContent, _after: BoardContent) =>
        client.createFlowNodes(handle, flowNodes.map(newFlowNodeDto));

/** Writing where nodes sit on the board: one patch per node that moved. */
export const writeSpots = (flowNodeIds: string[], events?: BoardEvents) =>
    async (client: HybridflowClient, handle: string, before: BoardContent, after: BoardContent) => {
        for (const id of flowNodeIds) {
            const flowNode = ops.findFlowNode(after, id)?.flowNode;
            if (!flowNode) continue;
            await client.patchFlowNode(handle, id,
                flowNode.spot ? { spot: { x: flowNode.spot.x, y: flowNode.spot.y } } : { clearSpot: true });
            if (events) {
                const previous = ops.findFlowNode(before, id)?.flowNode;
                if (previous) events.updated(previous, flowNode);
            }
        }
    };

/** Filing a workflow with the nodes it groups: one call, the rectangle the editor drew. */
export const writeCreateWorkflow = (workflow: Workflow, flowNodeIds: string[]) =>
    (client: HybridflowClient, handle: string, _before: BoardContent, _after: BoardContent) =>
        client.createWorkflow(handle, { id: workflow.id, name: workflow.name, flowNodes: flowNodeIds });

/** Deletes workflows removed by the gesture and returns them once the write succeeds. */
export const writeDeleteWorkflows = ({ allowMissing = false } = {}) =>
    async (client: HybridflowClient, handle: string, before: BoardContent, after: BoardContent): Promise<Workflow[]> => {
        const held = new Set((after.workflows ?? []).map(workflow => workflow.id));
        const removed = (before.workflows ?? []).filter(workflow => !held.has(workflow.id));
        if (!removed.length) return [];
        try {
            await client.deleteWorkflows(handle, removed.map(workflow => workflow.id));
        } catch (e) {
            // The server also removes workflows when it deletes their last flow node.
            if (!(allowMissing && e instanceof HybridflowError && e.gone)) throw e;
        }
        return removed;
    };
