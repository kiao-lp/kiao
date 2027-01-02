import { readBoardContent, writeBoardContent, BoardContent } from '../boardContent';
import * as ops from '../boardOps';
import { boardSlugOf } from '../boardSlug';
import { nextReleaseVersion, type ReleaseBump } from '../agentic-resources/release';
import { HybridflowClient, HybridflowError } from './HybridflowClient';
import {
    AgentDto, AgentPatchDto, AgentVersionDto, BoardPatchDto, BoardSummary,
    WorkflowWithFlowNodesDto,
    NewAgentDto, NewFlowNodeDto, NewRunnerDto,
    NewWorkflowDto,
    FlowNodeDto, FlowNodePatchDto,
    FlowNodeUsageTotalsDto,
    FolderDto,
    RunnerDto, RunnerPatchDto, SpotDto, BoardDetailDto,
    WorkflowDto, WorkflowPatchDto,
} from './types';

/** In-memory implementation of the Hybridflow client for tests of its consumers. */
export class FakeHybridflowClient {

    readonly calls: string[] = [];

    content: BoardContent;

    cursor = 1;

    summary: BoardSummary;

    boardsList: BoardSummary[];

    agentsList: AgentDto[] = [];
    agentHistory = new Map<string, AgentVersionDto[]>();

    runnersList: RunnerDto[] = [];

    constructor(content: BoardContent, slug = 'board') {
        this.content = content;
        this.summary = {
            id: '00000000-0000-4000-8000-000000000000', name: slug, slug,
            createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
            revision: 1, archived: false,
        };
        this.boardsList = [this.summary];
    }

    async startEvents() {
        return this.content.flowNodes.flatMap(({ type, archived, id, title, enabled }) =>
            !archived && (type === 'start' || type === 'kiao-ready')
                ? [{ id, type, name: title, board: this.summary.slug, enabled }] : []);
    }

    async schemaValues() {
        return this.content.flowNodes.filter(node => node.type === 'value' && node.valueType === 'json-schema' && !node.archived)
            .map(node => ({ id: node.id, title: node.title, value: node.value, uiSchema: node.uiSchema, boardSlug: this.summary.slug, boardName: this.summary.name }));
    }

    asClient(): HybridflowClient { return this as unknown as HybridflowClient; }

    elsewhere(change: (held: BoardContent) => BoardContent | null): void {
        const next = change(this.content);
        if (!next) return;
        this.content = next;
        this.cursor += 1;
        const waiting = this.watchers;
        this.watchers = [];
        waiting.forEach(wake => wake());
    }

    private watchers: (() => void)[] = [];

    private answer(includeArchived = false): BoardDetailDto {
        const content = writeBoardContent(includeArchived ? this.content : ops.liveBoard(this.content)) as {
            flowNodes: unknown[];
            workflows?: unknown[];
        };
        return {
            board: this.summary,

            flowNodes: content.flowNodes as unknown as FlowNodeDto[],
            workflows: (content.workflows ?? []) as unknown as WorkflowDto[],
            cursor: this.cursor,
        };
    }

    async boards(includeArchived = false): Promise<BoardSummary[]> {
        this.calls.push('boards');
        return this.boardsList.filter(board => includeArchived || !board.archived);
    }

    async boardFolders(): Promise<FolderDto[]> {
        return [];
    }

    async board(handle: string, _signal?: AbortSignal, includeArchived = false): Promise<BoardDetailDto> {
        this.calls.push(`board ${handle}`);
        return this.answer(includeArchived);
    }

    async createBoard(name: string, folderId?: string, fields?: Parameters<HybridflowClient['createBoard']>[2]): Promise<BoardDetailDto> {
        this.calls.push(`createBoard ${name}`);
        const trimmed = name.trim();
        if (!trimmed) throw new Error('a board is created with a name');
        this.assertNameFree(trimmed);
        const now = new Date().toISOString();
        const made: BoardSummary = {
            id: crypto.randomUUID(), name: trimmed, slug: this.freeSlug(trimmed),
            createdAt: now, updatedAt: now, revision: 1, archived: false, folderId, ...fields,
            showStatuses: fields?.showStatuses ?? true, showAgents: fields?.showAgents ?? true,
            showSchemaLinks: fields?.showSchemaLinks ?? true,
        };
        this.boardsList = [...this.boardsList, made];
        return {
            board: made, flowNodes: [],
            workflows: [], cursor: this.cursor,
        };
    }

    async patchBoard(handle: string, patch: BoardPatchDto, revision?: number): Promise<BoardSummary> {
        this.calls.push(`patchBoard ${handle} ${JSON.stringify(patch)}`);
        const board = this.findBoard(handle);
        if (!board) throw new HybridflowError(404, `no such board: ${handle}`);
        if (revision !== undefined && board.revision !== revision) throw new HybridflowError(409, 'board changed');
        const name = patch.name?.trim() ?? board.name;
        const slug = patch.slug ?? board.slug;
        if (this.boardsList.some(candidate => candidate !== board
            && candidate.name.toLowerCase() === name.toLowerCase())) {
            throw new HybridflowError(409, 'board name is taken');
        }
        if (this.boardsList.some(candidate => candidate !== board && (candidate.slug === slug || candidate.id === slug))) {
            throw new HybridflowError(409, 'board ID is taken');
        }
        const saved = { ...board, name, slug, aiDefaults: patch.aiDefaults ?? board.aiDefaults,
            status: patch.status ?? board.status, linkStyle: patch.linkStyle ?? board.linkStyle,
            showStatuses: patch.showStatuses ?? board.showStatuses, showAgents: patch.showAgents ?? board.showAgents,
            showSchemaLinks: patch.showSchemaLinks ?? board.showSchemaLinks,
            updatedAt: new Date().toISOString(), revision: board.revision + 1 };
        this.boardsList = this.boardsList.map(candidate => candidate === board ? saved : candidate);
        if (this.summary === board) this.summary = saved;
        return saved;
    }

    async deleteBoard(handle: string): Promise<void> {
        this.calls.push(`deleteBoard ${handle}`);
        if (!this.findBoard(handle)) throw new HybridflowError(404, `no such board: ${handle}`);
        this.boardsList = this.boardsList
            .filter(board => board.slug !== handle && board.id !== handle);
    }

    private findBoard(handle: string): BoardSummary | undefined {
        return this.boardsList.find(board => board.slug === handle || board.id === handle);
    }

    private assertNameFree(name: string): void {
        if (this.boardsList.some(board => board.name.toLowerCase() === name.toLowerCase())) {
            throw new HybridflowError(409, 'board name is taken');
        }
    }

    private freeSlug(name: string): string {
        const base = boardSlugOf(name);
        let slug = base;
        for (let attempt = 2; this.boardsList.some(board => board.slug === slug); attempt += 1) {
            slug = `${base}-${attempt}`;
        }
        return slug;
    }

    async changes(
        _boardId: string, since: number, opts: { signal?: AbortSignal } = {},
    ): Promise<{ changes: { seq: number; scope: string; kind: string }[]; cursor: number; more: boolean }> {
        if (this.cursor <= since) {
            await new Promise<void>((resolve, reject) => {
                this.watchers.push(resolve);
                opts.signal?.addEventListener('abort',
                    () => reject(new DOMException('aborted', 'AbortError')), { once: true });
            });
        }
        return {
            changes: [{ seq: this.cursor, scope: 'flowNode', kind: 'updated' }],
            cursor: this.cursor,
            more: false,
        };
    }

    async createFlowNodes(handle: string, flowNodes: NewFlowNodeDto[]): Promise<FlowNodeDto[]> {
        this.calls.push(`createFlowNodes ${handle} ${flowNodes.map(flowNode => flowNode.id ?? flowNode.title).join(',')}`);
        return [];
    }

    async patchFlowNode(handle: string, flowNodeId: string, patch: FlowNodePatchDto): Promise<FlowNodeDto | undefined> {
        this.calls.push(`patchFlowNode ${handle} ${flowNodeId} ${Object.keys(patch).sort().join('+')}`);
        return undefined;
    }

    async chainFlowNode(handle: string, fromId: string, toId: string): Promise<FlowNodeDto | undefined> {
        this.calls.push(`chainFlowNode ${handle} ${fromId} -> ${toId || 'none'}`);
        return undefined;
    }

    async deleteFlowNodes(handle: string, flowNodes: string[]): Promise<void> {
        this.calls.push(`deleteFlowNodes ${handle} ${flowNodes.join(',')}`);
    }

    usageTotalsByFlowNode: Record<string, FlowNodeUsageTotalsDto> = {};

    auditLogsByFlowNode: Record<string, string> = {};

    async flowNodeAuditLog(id: string): Promise<string> {
        this.calls.push(`flowNodeAuditLog ${id}`);
        return this.auditLogsByFlowNode[id] ?? '';
    }

    async flowNodeUsageTotals(handle: string, flowNodeId: string): Promise<FlowNodeUsageTotalsDto> {
        this.calls.push(`flowNodeUsageTotals ${handle} ${flowNodeId}`);
        return this.usageTotalsByFlowNode[flowNodeId] ?? {
            reports: 0, inputTokens: 0, outputTokens: 0,
            cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
        };
    }

    async createWorkflow(handle: string, workflow: NewWorkflowDto): Promise<WorkflowDto> {
        this.calls.push(`createWorkflow ${handle} ${workflow.id ?? workflow.name}`);
        return undefined as unknown as WorkflowDto;
    }

    async workflow(handle: string, id: string): Promise<WorkflowDto> {
        this.calls.push(`workflow ${handle} ${id}`);
        const workflow = this.content.workflows.find(group => group.id === id);
        if (!workflow) throw new Error(`No workflow ${id}`);
        return { ...workflow, createdAt: this.summary.createdAt, updatedAt: this.summary.updatedAt, revision: 1 };
    }

    async patchWorkflow(
        handle: string, workflowId: string, patch: WorkflowPatchDto,
    ): Promise<WorkflowDto | undefined> {
        this.calls.push(`patchWorkflow ${handle} ${workflowId} ${Object.keys(patch).sort().join('+')}`);
        return undefined;
    }

    async deleteWorkflows(handle: string, workflows: string[]): Promise<void> {
        this.calls.push(`deleteWorkflows ${handle} ${workflows.join(',')}`);
    }

    async agents(): Promise<AgentDto[]> {
        this.calls.push('agents');
        return [...this.agentsList];
    }

    async createAgent(agent: NewAgentDto): Promise<AgentDto> {
        this.calls.push(`createAgent ${agent.name}`);
        const made: AgentDto = {
            ...agent, name: agent.name ?? '', harnesses: agent.harnesses ?? ['claude', 'codex', 'pi', 'vibe'],
            id: `agent-${this.agentsList.length + 1}`,
            createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), revision: 1,
            version: '0.0.0', hasUnpublishedChanges: true,
        };
        this.agentsList = [...this.agentsList, made];
        return made;
    }

    async patchAgent(id: string, patch: AgentPatchDto): Promise<AgentDto> {
        this.calls.push(`patchAgent ${id} ${Object.keys(patch).sort().join('+')}`);
        const at = this.agentsList.findIndex(agent => agent.id === id);
        if (at < 0) throw new Error(`no such agent: ${id}`);
        const current = this.agentsList[at];
        if (Object.entries(patch).every(([field, value]) => (current[field as keyof AgentPatchDto] ?? '') === value)) return current;
        const next = { ...current, ...patch, revision: current.revision + 1, hasUnpublishedChanges: true };
        this.agentsList = [...this.agentsList.slice(0, at), next, ...this.agentsList.slice(at + 1)];
        return next;
    }

    async deletionStatus(_id: string) {
        return { noRemote: true, dirty: true, unpushed: false, remoteUnavailable: false, confirmation: 'confirmed' };
    }

    async deleteAgent(id: string): Promise<void> {
        this.calls.push(`deleteAgent ${id}`);
        this.agentsList = this.agentsList.filter(agent => agent.id !== id);
    }

    async publishAgent(id: string, bump: ReleaseBump): Promise<AgentDto> {
        this.calls.push(`publishAgent ${id} ${bump}`);
        const agent = this.agentsList.find(one => one.id === id);
        if (!agent) throw new Error(`no such agent: ${id}`);
        if (!agent.hasUnpublishedChanges) throw new Error('The agent repository has no unpublished changes');
        const version = nextReleaseVersion(agent.version ?? '0.0.0', bump);
        const published: AgentVersionDto = { agentId: id, name: agent.name, harnesses: agent.harnesses, description: agent.description,
            instructions: agent.instructions, version,
            publishedAt: new Date(0).toISOString() };
        const next = { ...agent, version, published, revision: agent.revision + 1, hasUnpublishedChanges: false };
        this.agentHistory.set(id, [...(this.agentHistory.get(id) ?? (agent.published ? [agent.published] : [])), published]);
        this.agentsList = this.agentsList.map(one => one.id === id ? next : one);
        return next;
    }

    async agentVersions(id: string) {
        const agent = this.agentsList.find(one => one.id === id);
        return this.agentHistory.get(id) ?? (agent?.published ? [agent.published] : []);
    }

    async agentRemote(_id: string) {
        return { hasRemote: false, behind: 0 };
    }

    async pullAgent(id: string): Promise<AgentDto> {
        this.calls.push(`pullAgent ${id}`);
        const agent = this.agentsList.find(one => one.id === id);
        if (!agent) throw new Error(`no such agent: ${id}`);
        return agent;
    }

    async agentDependencies() {
        return [];
    }

    async runners(): Promise<RunnerDto[]> {
        this.calls.push('runners');
        return [...this.runnersList];
    }

    async createRunner(runner: NewRunnerDto): Promise<RunnerDto> {
        this.calls.push(`createRunner ${runner.name}`);
        const made: RunnerDto = {
            ...runner, id: `runner-${this.runnersList.length + 1}`,
            createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), revision: 1,
        };
        this.runnersList = [...this.runnersList, made];
        return made;
    }

    async patchRunner(id: string, patch: RunnerPatchDto): Promise<RunnerDto> {
        this.calls.push(`patchRunner ${id} ${Object.keys(patch).sort().join('+')}`);
        const at = this.runnersList.findIndex(runner => runner.id === id);
        if (at < 0) throw new Error(`no such runner: ${id}`);
        const next = { ...this.runnersList[at], ...patch, revision: this.runnersList[at].revision + 1 };
        this.runnersList = [...this.runnersList.slice(0, at), next, ...this.runnersList.slice(at + 1)];
        return next;
    }

    async deleteRunner(id: string): Promise<void> {
        this.calls.push(`deleteRunner ${id}`);
        this.runnersList = this.runnersList.filter(runner => runner.id !== id);
    }
}

/** A fake serving the board a document's content describes. */
export const fakeClientOf = (content: unknown, slug = 'board'): FakeHybridflowClient =>
    new FakeHybridflowClient(readBoardContent(content), slug);

/** A fake serving a board built with the plugin's own operations. */
export const fakeClientFor = (content: BoardContent, slug = 'board'): FakeHybridflowClient =>
    new FakeHybridflowClient(content, slug);

/** Re-exported so a test that builds a board does not have to reach past this module. */
export { ops };
