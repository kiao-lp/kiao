import { hybridflowLinkOf } from 'kiao-worker/utils';
import type { HarnessChainRun, SystemScriptLog } from 'kiao-worker';
import type { GeometryReport, Placement } from './layout.js';
import type { WorkerClient } from '../files.js';
import type { BoardFlowNode, BoardSpot, BoardWhole, NewBoardFlowNode } from './model.js';

export interface SearchOptions {
    query?: string;
    board?: string;
    kind?: 'board' | 'workflow' | 'card';
    type?: string;
    status?: string;
    tag?: string;
    archived?: boolean;
    limit?: number;
    offset?: number;
}

type RunAction = 'stop' | 'resume' | 'restart' | 'forget';
type FolderAction = 'list' | 'create' | 'rename' | 'delete';
const boardPath = (handle: string) => `/boards/${encodeURIComponent(handle)}`;

interface Execution {
    id: string;
    agent: { agentId: string; version?: number | string; name: string; tag?: string; commit?: string };
}

export class BoardOperations {
    constructor(private readonly worker: WorkerClient) {}

    async search({ query, archived, limit, offset, ...filters }: SearchOptions) {
        type Hit = { kind: 'board' | 'workflow' | 'card'; board: string; id: string };
        const result = await this.worker.hybridflowRequest<{ hits: Hit[]; nextOffset?: number }>('GET', '/search', undefined, {
            ...filters,
            q: query,
            archived: archived ? '1' : undefined,
            limit: limit?.toString(),
            offset: offset?.toString(),
        });
        return { ...result, hits: result.hits.map(hit => hit.kind === 'workflow'
            ? hit : { ...hit, link: hybridflowLinkOf(hit.board, hit.kind === 'card' ? hit.id : undefined) }) };
    }

    validateCards(handle: string, flowNodes: NewBoardFlowNode[]) {
        return this.worker.hybridflowRequest(
            'POST',
            boardPath(handle) + '/flow-nodes',
            { flowNodes },
            { validate: '1' },
        );
    }

    planSerpentine(handle: string, request: object) {
        return this.worker.hybridflowRequest<{ moves: Placement[]; geometry: unknown; estimated: boolean }>(
            'POST', boardPath(handle) + '/layout/plan', request,
        );
    }

    geometry(handle: string, request: object) {
        return this.worker.hybridflowRequest<{ before: GeometryReport; after?: GeometryReport }>(
            'POST', boardPath(handle) + '/geometry', request,
        );
    }

    place(
        handle: string,
        moves: { id: string; ifMatch: number; spot: BoardSpot; size?: { w: number; h?: number } }[],
    ) {
        return this.worker.hybridflowRequest('PATCH', boardPath(handle) + '/layout', { moves });
    }

    copyBoard(handle: string) {
        return this.worker.copyBoard(handle);
    }

    pasteBoardClipboard(clipboard: object | string, name?: string, folderId?: string) {
        return this.worker.hybridflowRequest<Pick<BoardWhole, 'board'>>('POST', '/boards/clipboard', { clipboard, name, folderId });
    }

    pasteBoard(definition: object) {
        return this.worker.hybridflowRequest<Pick<BoardWhole, 'board' | 'workflows' | 'flowNodes'>>(
            'POST',
            '/board-instances',
            definition,
        );
    }

    pasteCards(handle: string, flowNodes: object[], workflow?: string, spot?: BoardSpot) {
        return this.worker.hybridflowRequest<{ flowNodes: BoardFlowNode[] }>(
            'POST',
            boardPath(handle) + '/flow-nodes/clipboard',
            { flowNodes, workflow, spot },
        );
    }

    checkCard(handle: string, id: string, request: object) {
        return this.worker.hybridflowRequest<
            Pick<BoardFlowNode, 'type' | 'status' | 'archived' | 'revision' | 'outputType'> & { issues: string[] }
        >('POST', boardPath(handle) + `/flow-nodes/${encodeURIComponent(id)}/check`, request);
    }

    async submitHuman(handle: string, id: string, output: unknown, ifMatch?: number) {
        if (output === undefined) throw new Error('Supply the human response in output.');
        const card = await this.checkCard(handle, id, { output });
        if (card.type !== 'human' || card.archived || !['todo', 'running', 'done'].includes(card.status))
            throw new Error('Work is available on an unarchived Human task marked todo, running or done.');
        if (ifMatch !== undefined && card.revision !== ifMatch)
            throw new Error(`Card changed since revision ${ifMatch}. Read it again.`);
        if (card.issues.length) throw new Error(card.issues.join('\n'));
        if (!card.outputType && typeof output !== 'string')
            throw new Error('A Human task without an output schema takes a text response.');
        const saved = await this.worker.patchFlowNode(handle, id, { status: 'done', output }, card.revision);
        return {
            id: saved.id,
            revision: saved.revision,
            status: saved.status,
            successor: saved.onSuccess?.flowNode,
        };
    }

    async executions(handle: string, id: string, offset: number, limit: number, detail = false) {
        const all = await this.worker.hybridflowRequest<Execution[]>(
            'GET',
            boardPath(handle) + `/flow-nodes/${encodeURIComponent(id)}/executions`,
        );
        const end = offset + limit;
        const page = all.reverse().slice(offset, end);
        return {
            executions: detail
                ? page
                : page.map(({ agent, ...record }) => {
                      const { agentId, version, name, tag, commit } = agent;
                      return { ...record, agent: { agentId, version, name, tag, commit } };
                  }),
            nextOffset: end < all.length ? end : undefined,
        };
    }

    schemaValue(id: string) {
        return this.worker.hybridflowRequest('GET', '/schema-values/' + encodeURIComponent(id));
    }

    async folders(action: FolderAction, id?: string, name?: string) {
        const entry = action === 'rename' || action === 'delete';
        const named = action === 'create' || action === 'rename';
        if (entry !== !!id?.trim() || named !== !!name?.trim()) {
            throw new Error(
                'Folder list takes no fields, create takes name, rename takes id and name, delete takes id.',
            );
        }
        const method = { list: 'GET', create: 'POST', rename: 'PATCH', delete: 'DELETE' }[action];
        const path = '/folders/boards' + (id ? '/' + encodeURIComponent(id) : '');
        return (
            (await this.worker.hybridflowRequest(method, path, named ? { name } : undefined)) ?? { deleted: id }
        );
    }

    async runnerOptions(harness?: string) {
        const result = await this.worker.hybridflowRequest<{
            defaultHarness: string;
            harnesses: { value: string }[];
        }>('GET', '/options');
        if (!harness) return result;
        const selected = result.harnesses.find((h) => h.value === harness);
        if (!selected)
            throw new Error(
                `Unknown harness ${harness}. Available: ${result.harnesses.map((h) => h.value).join(', ')}.`,
            );
        return selected;
    }

    runs() {
        return this.worker.hybridflowRequest<{ runs: HarnessChainRun[] }>('GET', '/chain-runs');
    }

    scriptLogs(runId: string) {
        return this.worker.hybridflowRequest<{ scripts: SystemScriptLog[] }>(
            'GET', `/chain-runs/${encodeURIComponent(runId)}/script-logs`,
        );
    }

    start(handle: string, id: string, name?: string, predecessorId?: string) {
        return this.worker.hybridflowRequest<{ run: HarnessChainRun | null }>('POST', '/chain-runs/play', {
            path: handle,
            flowNodeId: id,
            name,
            predecessorId,
            afterPredecessor: predecessorId ? true : undefined,
        });
    }

    async actOnRun(action: RunAction, runId: string, startTurn?: boolean) {
        if (startTurn !== undefined && action !== 'resume') throw new Error('startTurn applies only to resume.');
        return (
            (await this.worker.hybridflowRequest('POST', '/chain-runs/' + action, {
                runId,
                startTurn: action === 'resume' ? (startTurn ?? true) : undefined,
            })) ?? { runId, action }
        );
    }
}
