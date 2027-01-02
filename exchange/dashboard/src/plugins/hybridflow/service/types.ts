import type { CardTestDefinition, ManagedAgentVersion } from 'kiao-worker';
import type { AIDefaults } from '../flowNodeSettings';
import type { BoardDisplay, BoardLinkStyle, FlowNodeDataTypes } from '@kiao-dashboard-kit/board-drawing';
import type { CallFields } from '../flowNodeCall';
import type { HarnessUsageFields } from '../flowNodeHarnessUsage';
import type { RoleFields } from '../flowNodeRole';
import type { FlowNodeStatus } from '../flowNodeStatus';
import type { SystemScriptFields } from '../flowNodeSystemScript';
/** operation/hybridflow-store wire contracts. */

/** A card hit from the store's cross-board search. */
export interface StartEvent {
    id: string;
    board: string;
    name: string;
    type: 'start' | 'kiao-ready';
    enabled?: boolean;
}

export interface ContextGroup {
    description?: string;
    id: string;
    name: string;
    values?: Record<string, unknown>;
    valuesType?: string;
    files?: string[];
}

export interface ConversationLinks {
    chat?: string;
    secondaryChats?: string[];
}

export interface ConversationEdit {
    id: string;
    action: 'add' | 'promote' | 'demote' | 'unlink';
}

export type { BoardDisplay } from '@kiao-dashboard-kit/board-drawing';

export interface BoardGroup extends ContextGroup, ConversationLinks, BoardDisplay {
    aiDefaults?: AIDefaults;
    linkStyle?: BoardLinkStyle;
    boardFolder?: string;
}

export interface Workflow extends ContextGroup {
    revision?: number;
    workflowFolder?: string;
}

export interface GroupPatchDto {
    description?: string;
    name?: string;
    files?: string[];
    valuesType?: string;
    setValues?: Record<string, unknown>;
    removeValues?: string[];
}

export interface BoardPatchDto extends GroupPatchDto, BoardDisplay {
    aiDefaults?: AIDefaults;
    conversation?: ConversationEdit;
    linkStyle?: BoardLinkStyle;
    archive?: boolean;
    folderId?: string;
    boardFolder?: string;
    slug?: string;
    status?: FlowNodeStatus;
}

export interface BoardSummary extends BoardGroup {
    slug: string;
    createdAt: string;
    updatedAt: string;
    revision: number;
    archived: boolean;
    folderId?: string;
    status?: FlowNodeStatus;
}

export interface FolderDto {
    id: string;
    name: string;
}

export interface SettingsDto extends AIDefaults {
    folder?: string;

    runner?: string;
    /** Preserve unknown settings from newer instances without interpreting them. */
    extra?: Record<string, string>;
}

export interface SuccessDto {
    flowNode?: string;
    /** Ordered successors of a gateway or limiter. */
    flowNodes?: string[];
    mode?: string;

    compact?: boolean;
}

export interface FlowNodeRoute {
    condition: string;
    flowNode: string;
}

export interface SpotDto {
    x: number;
    y: number;
}

/** Resized dimensions; an absent height keeps the card's natural one. */
export interface SizeDto {
    w: number;
    h?: number;
}

export interface CriterionDto {
    id: string;
    text: string;
}

export interface FlowNodeDto extends ConversationLinks, RoleFields, SystemScriptFields, CallFields, HarnessUsageFields, FlowNodeDataTypes {
    tests?: CardTestDefinition[];
    id: string;
    title: string;
    type: string;
    tags?: string[];
    note?: string;
    value?: unknown;
    valueType?: string;
    uiSchema?: Record<string, unknown>;
    body?: string;
    assignee?: string;
    multiPartTemplate?: boolean;
    criteria?: CriterionDto[];
    complexity?: number;
    settings?: SettingsDto;
    at?: string;

    duration?: string;
    enabled?: boolean;
    deleteWorkflowFolder?: boolean;
    maxPasses?: number;
    remainingPasses?: number;
    spot?: SpotDto;
    size?: SizeDto;
    status: string;
    repeatable?: boolean;
    completion?: number;
    executionChat?: string;
    /** Marks the flow node as archived. */
    archived?: boolean;
    onSuccess?: SuccessDto;
    branchLabels?: Record<string, string>;
    routes?: FlowNodeRoute[];
    run?: string;

    workflow?: string;
    createdAt: string;
    updatedAt: string;
    revision: number;
    output?: unknown;
}

export interface WorkflowWithFlowNodesDto {
    workflow: WorkflowDto;
    flowNodes: FlowNodeDto[];
}

/** Member flow nodes store the workflow ID. */
export interface WorkflowDto extends Workflow {
    createdAt: string;
    updatedAt: string;
    revision: number;
}

export interface NewWorkflowDto extends Partial<Workflow> {
    flowNodes?: string[];
}

export interface WorkflowPatchDto extends GroupPatchDto {
    workflowFolder?: string;
}

export interface BoardDetailDto {
    board: BoardSummary;
    flowNodes: FlowNodeDto[];
    workflows: WorkflowDto[];
    /** Read sequence; send as since to watch without a gap after this snapshot. */
    cursor: number;
}

export interface FlowNodePatchDto extends RoleFields, SystemScriptFields, CallFields, HarnessUsageFields, FlowNodeDataTypes {
    tests?: CardTestDefinition[];
    conversation?: ConversationEdit;
    title?: string;
    note?: string;
    value?: unknown;
    valueType?: string;
    uiSchema?: Record<string, unknown> | null;
    output?: unknown;
    type?: string;
    tags?: string[];
    body?: string;
    assignee?: string;
    multiPartTemplate?: boolean;
    criteria?: CriterionDto[];
    complexity?: number;
    clearComplexity?: boolean;
    settings?: SettingsDto;
    at?: string;

    duration?: string;
    enabled?: boolean;
    deleteWorkflowFolder?: boolean;
    maxPasses?: number;
    resetPasses?: boolean;
    status?: string;
    repeatable?: boolean;
    /** Set whether the flow node is archived. */
    archived?: boolean;
    onSuccess?: SuccessDto;
    branchLabels?: Record<string, string>;
    routes?: FlowNodeRoute[];
    chat?: string;
    spot?: SpotDto;
    clearSpot?: boolean;
    size?: SizeDto;
    workflow?: string;
}

/** The service honours client-minted ids for optimistic creation and pasted chains. */
export interface NewFlowNodeDto extends ConversationLinks, RoleFields, SystemScriptFields, CallFields, HarnessUsageFields, FlowNodeDataTypes {
    tests?: CardTestDefinition[];
    id?: string;
    title: string;
    type?: string;
    tags?: string[];
    note?: string;
    value?: unknown;
    valueType?: string;
    uiSchema?: Record<string, unknown>;
    body?: string;
    assignee?: string;
    multiPartTemplate?: boolean;
    criteria?: CriterionDto[];
    complexity?: number;
    settings?: SettingsDto;
    at?: string;

    duration?: string;
    enabled?: boolean;
    deleteWorkflowFolder?: boolean;
    maxPasses?: number;
    remainingPasses?: number;
    spot?: SpotDto;
    size?: SizeDto;
    status?: string;
    repeatable?: boolean;

    archived?: boolean;
    onSuccess?: SuccessDto;
    branchLabels?: Record<string, string>;
    routes?: FlowNodeRoute[];
    workflow?: string;
}

export interface ChangeDto {
    seq: number;
    at: string;
    scope: 'board' | 'flowNode' | 'workflow' | 'agent' | 'runner';
    kind: 'created' | 'updated' | 'deleted';
    board?: string;
    flowNode?: string;
    agent?: string;
    runner?: string;
    workflow?: string;
    actor?: string;
    revision?: number;
}

export type { AgentDto, AgentVersionDto, NewAgentDto, AgentPatchDto } from '../agentic-resources/types';

/** settings. runner references the runner id. */
export interface RunnerDto {
    id: string;
    name: string;
    /** Last heartbeat; absent if never seen. */
    lastSeen?: string;
    createdAt: string;
    updatedAt: string;
    revision: number;
}

/** Runner id is generated server-side. */
export interface NewRunnerDto {
    name: string;
}

export interface RunnerPatchDto {
    name?: string;
}

/**
 * Summed AI usage reports.
 * Cache and reasoning tokens are subsets of input/output, never additional spend.
 */
export interface FlowNodeUsageTotalsDto {
    reports: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
    costUsdMicros?: number;
}

export interface ChangesDto {
    changes: ChangeDto[];
    cursor: number;
    more: boolean;
}

export interface SchemaValueDto {
    id: string;
    title: string;
    value: unknown;
    uiSchema?: Record<string, unknown>;
    boardSlug: string;
    boardName: string;
}


export interface TaskExecutionDto {
    id: string;
    conversationId: string;
    turnId: string;
    runnerId?: string;
    runId?: string;
    harness: string;
    model: string;
    effort: string;
    agent: ManagedAgentVersion;
    at: string;
}

export interface LayoutMove {
    id: string;
    ifMatch: number;
    spot: SpotDto;
}

export interface LayoutSelection {
    cards: string[];
    measuredHeights: Record<string, number>;
}

export interface GeometryOverlap {
    kind: 'card-card' | 'card-frame' | 'frame-frame';
    a: string;
    b: string;
    intersection: { x: number; y: number; w: number; h: number };
}
