/** Board export/import as one JSON file. */

import { DEFAULT_LINK_STYLE, isBoardLinkStyle, readBranchLabels, readDataTypes, readSize, type FlowNodeDataTypes } from '@kiao-dashboard-kit/board-drawing';
import { readAssignee, readComplexity, readCriteria, readTags } from './boardContent';
import type { AIDefaults } from './flowNodeSettings';
import { readDuration, readSchedule } from './flowNodeSchedule';
import { readCall, type CallFields } from './flowNodeCall';
import { readHarnessUsage, type HarnessUsageFields } from './flowNodeHarnessUsage';
import { readRole, type RoleFields } from './flowNodeRole';
import { readLimiter } from './flowNodeLimiter';
import { isScriptType, readExecutionFields, type SystemScriptFields } from './flowNodeSystemScript';
import { READY, readNodeStatus, readRepeatable, readStatus, type FlowNodeStatus } from './flowNodeStatus';
import { readSuccess, saysSuccess, successFor, writeSuccess } from './flowNodeSuccess';
import { hasRoutes, isManualTask, isRetiredFlowNodeType, readEventOptions, readType } from './flowNodeType';
import { readRoutes } from './flowNodeRoutes';
import { upgradeBoardArchiveV1 } from './boardArchiveV1';
import { chainConnectionIssue } from './flowConnections';
import { schemaCardPresentation } from './valueType';
import { HybridflowError, type HybridflowClient } from './service';
import type {
    BoardDetailDto, BoardSummary, CriterionDto, FlowNodeDto, FlowNodeRoute,
    SettingsDto, SizeDto, SpotDto, SuccessDto, WorkflowDto,
} from './service';
import type { BoardDisplay } from './service/types';

export const BOARD_ARCHIVE_KIND = 'kiao-board';
export const BOARD_ARCHIVE_VERSION = 2;

export interface ArchivedFlowNode extends RoleFields, SystemScriptFields, CallFields, HarnessUsageFields, FlowNodeDataTypes {
    enabled?: boolean;
    deleteWorkflowFolder?: boolean;
    value?: unknown;
    valueType?: string;
    uiSchema?: Record<string, unknown>;
    id: string;
    title: string;
    type?: string;
    tags?: string[];
    body?: string;
    assignee?: string;
    multiPartTemplate?: boolean;
    note?: string;
    criteria?: CriterionDto[];
    complexity?: number;
    settings?: SettingsDto;
    at?: string;
    duration?: string;
    maxPasses?: number;
    remainingPasses?: number;
    spot?: SpotDto;
    size?: SizeDto;
    status?: string;
    repeatable?: boolean;
    archived?: boolean;
    onSuccess?: SuccessDto;
    routes?: FlowNodeRoute[];
    branchLabels?: Record<string, string>;
    workflow?: string;
}

type ArchivedWorkflow = Pick<WorkflowDto, 'id' | 'name' | 'workflowFolder' | 'files' | 'values' | 'valuesType' | 'description'>;
type ArchivedBoardFields = Pick<BoardSummary, 'aiDefaults' | 'linkStyle' | 'boardFolder' | 'files' | 'values' | 'valuesType' | 'description'>;

export interface BoardArchive extends ArchivedBoardFields, BoardDisplay {
    name: string;
    archived: boolean;
    status?: FlowNodeStatus;
    flowNodes: ArchivedFlowNode[];
    workflows: ArchivedWorkflow[];
}

export const boardArchiveText = (detail: BoardDetailDto): string =>
    JSON.stringify({
        kind: BOARD_ARCHIVE_KIND,
        version: BOARD_ARCHIVE_VERSION,
        name: detail.board.name, description: detail.board.description, boardFolder: detail.board.boardFolder, files: detail.board.files, values: detail.board.values,
        valuesType: detail.board.valuesType, aiDefaults: detail.board.aiDefaults,
        linkStyle: detail.board.linkStyle === DEFAULT_LINK_STYLE ? undefined : detail.board.linkStyle,
        showStatuses: detail.board.showStatuses === false ? false : undefined,
        showAgents: detail.board.showAgents === false ? false : undefined,
        showSchemaLinks: detail.board.showSchemaLinks === false ? false : undefined,
        status: detail.board.status === READY ? undefined : detail.board.status,
        ...(detail.board.archived ? { archived: true } : {}),
        flowNodes: detail.flowNodes.map(archivedFlowNode),
        workflows: detail.workflows.map(workflow => ({
            id: workflow.id, name: workflow.name, description: workflow.description, workflowFolder: workflow.workflowFolder, files: workflow.files, values: workflow.values,
            valuesType: workflow.valuesType,
        })),
    }, null, 2);

export const boardArchiveFilename = (slug: string): string => `${slug}.json`;

const archivedFlowNode = (flowNode: FlowNodeDto): ArchivedFlowNode => ({
    id: flowNode.id,
    title: flowNode.title,
    ...(optional(flowNode.type) ? { type: flowNode.type } : {}),
    ...(flowNode.tags?.length ? { tags: flowNode.tags } : {}),
    ...(optional(flowNode.body) ? { body: flowNode.body } : {}),
    ...(isManualTask(flowNode.type) && flowNode.assignee ? { assignee: flowNode.assignee } : {}),
    ...(flowNode.multiPartTemplate ? { multiPartTemplate: true } : {}),
    ...(optional(flowNode.note) ? { note: flowNode.note } : {}),
    ...(flowNode.criteria?.length ? { criteria: flowNode.criteria } : {}),
    ...(flowNode.complexity !== undefined ? { complexity: flowNode.complexity } : {}),
    ...(flowNode.settings && !emptySettings(flowNode.settings) ? { settings: flowNode.settings } : {}),
    ...(optional(flowNode.at) ? { at: flowNode.at } : {}),
    ...(optional(flowNode.duration) ? { duration: flowNode.duration } : {}),
    ...(flowNode.type === 'value' ? { value: flowNode.value, valueType: flowNode.valueType } : {}),
    ...schemaCardPresentation(flowNode),
    ...readDataTypes(readType(flowNode.type, {}), flowNode),
    ...(flowNode.type === 'role' ? { roleId: flowNode.roleId, roleKind: flowNode.roleKind, people: flowNode.people, description: flowNode.description } : {}),
    ...readCall(flowNode.type, flowNode.call),
    ...readHarnessUsage(flowNode.type, flowNode.harnessUsage),
    ...readEventOptions(flowNode.type, flowNode),
    ...readExecutionFields(flowNode.type, flowNode),
    ...(flowNode.type === 'limiter' ? readLimiter(flowNode) : {}),
    ...(flowNode.spot ? { spot: flowNode.spot } : {}),
    ...(flowNode.size ? { size: flowNode.size } : {}),
    ...(optional(flowNode.status) ? { status: flowNode.status } : {}),
    ...(flowNode.repeatable ? { repeatable: true } : {}),
    ...(flowNode.archived ? { archived: true } : {}),
    ...archiveSuccess(flowNode.onSuccess, flowNode.type, flowNode.settings),
    ...(flowNode.routes?.length ? { routes: flowNode.routes } : {}),
    ...(flowNode.branchLabels ? { branchLabels: flowNode.branchLabels } : {}),
    ...(optional(flowNode.workflow) ? { workflow: flowNode.workflow } : {}),
});

const archiveSuccess = (raw: SuccessDto | undefined, type?: string, settings?: SettingsDto): { onSuccess?: SuccessDto } => {
    const kind = readType(type, { agent: settings?.agent, model: settings?.model });
    const success = successFor(readSuccess(raw), kind);
    if (!saysSuccess(success)) return {};
    const written = writeSuccess(success) as SuccessDto;
    if (kind !== 'ai') delete written.mode;
    return { onSuccess: written };
};

const optional = (value: string | undefined): boolean =>
    value !== undefined && value.trim() !== '';

const emptySettings = (settings: SettingsDto): boolean =>
    !optional(settings.agent) && !optional(settings.harness) && !optional(settings.profileId) &&
    !optional(settings.model) && !optional(settings.effort)
    && !optional(settings.permission) && !optional(settings.folder) && !optional(settings.runner)
    && !settings.extra;

/** Strict on kind, version, name, and list types. */
export const readBoardArchive = (text: string): BoardArchive | null => {
    const source = parse(text);
    if (!source || source.kind !== BOARD_ARCHIVE_KIND) return null;
    const parsed = source.version === 1 ? upgradeBoardArchiveV1(source) : source;
    if (!parsed || parsed.version !== BOARD_ARCHIVE_VERSION) return null;
    const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
    if (!name) return null;
    if (!Array.isArray(parsed.flowNodes) || !Array.isArray(parsed.workflows)) return null;
    const fields = readGroupFields(parsed, 'boardFolder');
    const { linkStyle, showStatuses, showAgents, showSchemaLinks } = parsed;
    if (!fields
        || (linkStyle !== undefined && !isBoardLinkStyle(linkStyle))
        || (showStatuses !== undefined && typeof showStatuses !== 'boolean')
        || (showAgents !== undefined && typeof showAgents !== 'boolean')
        || (showSchemaLinks !== undefined && typeof showSchemaLinks !== 'boolean')) return null;
    const flowNodes: ArchivedFlowNode[] = [];
    for (const raw of parsed.flowNodes) {
        if (isRetiredFlowNodeType(asObject(raw)?.type)) continue;
        const flowNode = readArchivedFlowNode(raw);
        if (!flowNode) return null;
        flowNodes.push(flowNode);
    }
    const workflows: ArchivedWorkflow[] = [];
    for (const raw of parsed.workflows) {
        const workflow = readArchivedWorkflow(raw);
        if (!workflow) return null;
        workflows.push(workflow);
    }
    const heldNodes = new Set(flowNodes.map(flowNode => flowNode.id));
    const heldWorkflows = new Set(workflows.map(workflow => workflow.id));
    for (const flowNode of flowNodes) {
        flowNode.onSuccess = chainWithin(flowNode.onSuccess, heldNodes, flowNode.type);
        flowNode.branchLabels = readBranchLabels(flowNode.branchLabels, flowNode.type, flowNode.onSuccess?.flowNodes ?? []);
        if (flowNode.routes) flowNode.routes = readRoutes(flowNode.routes, flowNode.onSuccess?.flowNodes ?? []);
        if (flowNode.workflow && !heldWorkflows.has(flowNode.workflow)) delete flowNode.workflow;
    }
    const aiDefaults = asObject(parsed.aiDefaults);
    return {
        name, ...fields,
        ...(aiDefaults && { aiDefaults: aiDefaultsOf(aiDefaults) }),
        ...(linkStyle && { linkStyle }),
        ...(showStatuses !== undefined && { showStatuses }),
        ...(showAgents !== undefined && { showAgents }),
        ...(showSchemaLinks !== undefined && { showSchemaLinks }),
        archived: parsed.archived === true,
        ...(typeof parsed.status === 'string' ? { status: readStatus(parsed.status) } : {}),
        flowNodes, workflows,
    };
};

const parse = (text: string): Record<string, unknown> | null => {
    try {
        const parsed: unknown = JSON.parse(text);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : null;
    } catch {
        return null;
    }
};

const asObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const readArchivedFlowNode = (raw: unknown): ArchivedFlowNode | null => {
    const source = asObject(raw);
    if (!source) return null;
    const id = text(source.id).trim();
    if (!id) return null;
    const status = readStatus(source.status);
    const chain = chainOf(source.onSuccess);
    const type = text(source.type).trim();
    if (type === 'system-script' && source.scriptType !== undefined && source.scriptType !== '' && !isScriptType(source.scriptType)) return null;
    const settings = settingsOf(source.settings);
    const kind = readType(type, settings.settings ?? {});
    return {
        id,
        title: text(source.title),
        ...(type ? { type } : {}),
        ...tagsOf(source.tags),
        ...(optional(text(source.body)) ? { body: text(source.body) } : {}),
        ...readAssignee(readType(type, settings.settings ?? {}), source.assignee),
        ...(source.multiPartTemplate === true ? { multiPartTemplate: true } : {}),
        ...(typeof source.note === 'string' ? { note: source.note } : {}),
        ...criteriaOf(source.criteria),
        ...complexityOf(source.complexity),
        ...settings,
        ...scheduleOf(source),
        ...(type === 'value' ? { value: source.value, valueType: text(source.valueType) } : {}),
        ...schemaCardPresentation(source),
        ...readDataTypes(readType(type, {}), source),
        ...readRole(readType(type, {}), source),
        ...readCall(type, source.call),
        ...readHarnessUsage(type, source.harnessUsage),
        ...readEventOptions(type, source),
        ...readExecutionFields(type, source),
        ...(type === 'limiter' ? readLimiter(source) : {}),
        ...spotOf(source.spot),
        ...sizeOf(source.size),
        status: readNodeStatus(kind, status === 'running' || status === 'waiting-refresh' ? 'interrupted' : status),
        ...(readRepeatable(kind, source.repeatable) ? { repeatable: true } : {}),
        ...(source.archived === true ? { archived: true } : {}),
        ...chain,
        branchLabels: readBranchLabels(source.branchLabels, type, chain.onSuccess?.flowNodes ?? []),
        ...(hasRoutes(readType(type, {})) ? { routes: readRoutes(source.routes, chain.onSuccess?.flowNodes ?? []) } : {}),
        ...(optional(text(source.workflow)) ? { workflow: text(source.workflow).trim() } : {}),
    };
};

const readArchivedWorkflow = (raw: unknown): ArchivedWorkflow | null => {
    const source = asObject(raw);
    const id = text(source?.id).trim();
    if (!source || !id) return null;
    const fields = readGroupFields(source, 'workflowFolder');
    return fields && { id, name: text(source.name), ...fields };
};

const readGroupFields = (source: Record<string, unknown>, folderKey: 'boardFolder' | 'workflowFolder') => {
    const folder = source[folderKey];
    const { description, files, values, valuesType } = source;
    if (description !== undefined && typeof description !== 'string') return null;
    if (folder !== undefined && typeof folder !== 'string') return null;
    if (files !== undefined && (!Array.isArray(files) || files.some(file => typeof file !== 'string'))) return null;
    if (valuesType !== undefined && typeof valuesType !== 'string') return null;
    const fields = asObject(values);
    if (values !== undefined && !fields) return null;
    return {
        ...(description ? { description } : {}), ...(folder ? { [folderKey]: folder } : {}),
        ...(files?.length ? { files: files as string[] } : {}), ...(fields ? { values: fields } : {}),
        ...(valuesType ? { valuesType } : {}),
    };
};

const tagsOf = (raw: unknown): { tags?: string[] } => {
    const tags = readTags(raw);
    return tags.length ? { tags } : {};
};

const criteriaOf = (raw: unknown): { criteria?: CriterionDto[] } => {
    const criteria = readCriteria(raw);
    return criteria.length ? { criteria } : {};
};

const complexityOf = (raw: unknown): { complexity?: number } => {
    const complexity = readComplexity(raw);
    return complexity === null ? {} : { complexity };
};

const aiDefaultsOf = (source: Record<string, unknown>): AIDefaults => {
    const defaults: AIDefaults = {};
    for (const key of ['agent', 'harness', 'profileId', 'model', 'effort', 'permission'] as const) {
        const value = text(source[key]).trim();
        if (value) defaults[key] = value;
    }
    return defaults;
};

const settingsOf = (raw: unknown): { settings?: SettingsDto } => {
    const source = asObject(raw);
    if (!source) return {};
    const settings: SettingsDto = aiDefaultsOf(source);
    for (const key of ['folder', 'runner'] as const) {
        if (optional(text(source[key]))) settings[key] = text(source[key]).trim();
    }
    const extra = asObject(source.extra);
    if (extra) {
        const kept: Record<string, string> = {};
        for (const [key, value] of Object.entries(extra)) {
            if (typeof value === 'string') kept[key] = value;
        }
        if (Object.keys(kept).length) settings.extra = kept;
    }
    return Object.keys(settings).length ? { settings } : {};
};

const scheduleOf = (source: Record<string, unknown>): { at?: string; duration?: string } => ({
    ...(readSchedule(source.at) ? { at: readSchedule(source.at) } : {}),
    ...(readDuration(source.duration) ? { duration: readDuration(source.duration) } : {}),
});

const spotOf = (raw: unknown): { spot?: SpotDto } => {
    const source = asObject(raw);
    if (!source || typeof source.x !== 'number' || typeof source.y !== 'number'
        || !Number.isFinite(source.x) || !Number.isFinite(source.y)) {
        return {};
    }
    return { spot: { x: source.x, y: source.y } };
};

const sizeOf = (raw: unknown): { size?: SizeDto } => {
    const size = readSize(raw);
    return size ? { size } : {};
};

const chainOf = (raw: unknown): { onSuccess?: SuccessDto } => {
    const source = asObject(raw);
    if (!source) return {};
    const flowNode = text(source.flowNode).trim();
    const flowNodes = (Array.isArray(source.flowNodes) ? source.flowNodes : [])
        .filter((entry): entry is string => typeof entry === 'string')
        .map(entry => entry.trim())
        .filter(entry => entry !== '');
    const mode = text(source.mode).trim();
    const compact = source.compact === true;
    if (!flowNode && !flowNodes.length && !mode && !compact) return {};
    return {
        onSuccess: {
            ...(flowNode ? { flowNode } : {}),
            ...(flowNodes.length ? { flowNodes } : {}),
            ...(mode ? { mode } : {}),
            ...(compact ? { compact } : {}),
        },
    };
};

const chainWithin = (success: SuccessDto | undefined, held: Set<string>, type?: string): SuccessDto | undefined => {
    if (!success) return undefined;
    const flowNode = success.flowNode && held.has(success.flowNode) ? success.flowNode : undefined;
    const branches = success.flowNodes ?? [];
    const flowNodes = type === 'limiter' && !held.has(branches[0]) ? [] : branches.filter(branch => held.has(branch));
    if (!flowNode && !flowNodes.length && !success.mode && !success.compact) return undefined;
    return {
        ...(flowNode ? { flowNode } : {}),
        ...(flowNodes.length ? { flowNodes } : {}),
        ...(success.mode ? { mode: success.mode } : {}),
        ...(success.compact ? { compact: success.compact } : {}),
    };
};

export interface BoardImportResult {
    board: BoardSummary;

    droppedRefs: number;
}

/** Create workflows first, then add the connected nodes in one batch. */
export const importBoardArchive = async (
    client: HybridflowClient, archive: BoardArchive,
): Promise<BoardImportResult> => {
    const connected = archive.flowNodes.map(node => ({
        id: node.id, title: node.title, type: readType(node.type, {}), archived: node.archived,
        onSuccess: readSuccess(node.onSuccess),
    }));
    const issue = chainConnectionIssue(connected);
    if (issue) throw new Error(issue);
    const [agents, runners] = await Promise.all([client.agents(), client.runners()]);
    const knownAgents = new Set(agents.map(agent => agent.id));
    const knownRunners = new Set(runners.map(runner => runner.id));
    let droppedRefs = 0;
    const knownAgent = (id: string | undefined): string | undefined => {
        if (!id) return undefined;
        if (knownAgents.has(id)) return id;
        droppedRefs += 1;
        return undefined;
    };
    const knownRunner = (id: string | undefined): string | undefined => {
        if (!id) return undefined;
        if (knownRunners.has(id)) return id;
        droppedRefs += 1;
        return undefined;
    };
    const knownSettings = (settings: SettingsDto | undefined): SettingsDto | undefined => {
        if (!settings) return undefined;
        const agent = knownAgent(settings.agent);
        const runner = knownRunner(settings.runner);
        if (agent === settings.agent && runner === settings.runner) return settings;
        const kept: SettingsDto = { ...settings };
        if (agent) kept.agent = agent;
        else {
            delete kept.agent;
            delete kept.harness;
            delete kept.profileId;
            delete kept.model;
        }
        if (runner) kept.runner = runner;
        else delete kept.runner;
        return kept;
    };
    const restoreValuesType = async (valuesType: string | undefined, patch: (type: string) => Promise<unknown>) => {
        if (!valuesType) return;
        try {
            await patch(valuesType);
        } catch (cause) {
            if (!(cause instanceof HybridflowError && cause.gone)) throw cause;
            droppedRefs += 1;
        }
    };

    const { boardFolder, description, files, values, status, linkStyle, showStatuses, showAgents, showSchemaLinks } = archive;
    const made = await client.createBoard(archive.name, undefined, {
        boardFolder, description, files, values, status, linkStyle, showStatuses, showAgents, showSchemaLinks,
    });
    const handle = made.board.id;
    try {
        for (const { valuesType: _valuesType, ...grouping } of archive.workflows) {
            await client.createWorkflow(handle, grouping);
        }
        if (archive.flowNodes.length) {
            await client.createFlowNodes(handle, archive.flowNodes.map(flowNode => ({
                id: flowNode.id,
                title: flowNode.title,
                type: flowNode.type,
                tags: flowNode.tags,
                body: flowNode.body,
                assignee: flowNode.assignee,
                multiPartTemplate: flowNode.multiPartTemplate,
                note: flowNode.note,
                value: flowNode.value, valueType: flowNode.valueType, ...schemaCardPresentation(flowNode),
                inputType: flowNode.inputType, outputType: flowNode.outputType,
                roleId: flowNode.roleId, roleKind: flowNode.roleKind, people: flowNode.people, description: flowNode.description,
                criteria: flowNode.criteria,
                complexity: flowNode.complexity,
                settings: knownSettings(flowNode.settings),
                at: flowNode.at,
                duration: flowNode.duration,
                ...readCall(flowNode.type, flowNode.call),
                ...readHarnessUsage(flowNode.type, flowNode.harnessUsage),
                ...readEventOptions(flowNode.type, flowNode, !!flowNode.settings?.runner && !knownRunners.has(flowNode.settings.runner)),
                ...readExecutionFields(flowNode.type, flowNode),
                ...(flowNode.type === 'limiter' ? readLimiter(flowNode) : {}),
                spot: flowNode.spot,
                size: flowNode.size,
                status: flowNode.status,
                repeatable: flowNode.repeatable,
                archived: flowNode.archived,
                onSuccess: flowNode.onSuccess,
                branchLabels: flowNode.branchLabels,
                routes: flowNode.routes,
                workflow: flowNode.workflow,
            })));
        }
        let board = made.board;
        // Restore defaults last so an archived task with unset options stays unchanged.
        if (archive.aiDefaults) {
            const aiDefaults = knownSettings(archive.aiDefaults);
            if (archive.aiDefaults.agent && aiDefaults && !aiDefaults.agent) delete aiDefaults.effort;
            board = await client.patchBoard(handle, { aiDefaults });
        }
        // An imported schema card must exist before a group can select it.
        await restoreValuesType(archive.valuesType, async valuesType => {
            board = await client.patchBoard(handle, { valuesType });
        });
        for (const workflow of archive.workflows) {
            await restoreValuesType(workflow.valuesType, valuesType => client.patchWorkflow(handle, workflow.id, { valuesType }));
        }
        if (archive.archived) await client.archiveBoard(handle, true);
        return { board, droppedRefs };
    } catch (cause) {
        await client.deleteBoard(handle).catch(() => undefined);
        throw cause;
    }
};

/** Uses FileReader for consistent behavior across browsers. */
export const readFileText = (file: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
        reader.readAsText(file);
    });

export const downloadTextFile = (
    filename: string, text: string, mime = 'application/json',
): void => {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
};
