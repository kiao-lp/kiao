import { describe, it, expect } from 'vitest';

/** One board in one file, and back: what the download writes is what the import replays — the nodes. */
import {
    BOARD_ARCHIVE_KIND, BOARD_ARCHIVE_VERSION, boardArchiveFilename, boardArchiveText,
    importBoardArchive, readBoardArchive,
} from './boardArchive';
import { HybridflowError } from './service';
import type {
    AgentDto, BoardDetailDto, BoardSummary, FlowNodeDto,
    RunnerDto, WorkflowDto,
} from './service';

const summary = (over: Partial<BoardSummary> = {}): BoardSummary => ({
    id: 'board-id', name: 'Major', slug: 'major',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-09-01T10:00:00.000Z',
    revision: 3, archived: false,
    ...over,
});

const flowNode = (over: Partial<FlowNodeDto> & { id: string }): FlowNodeDto => ({
    title: `node ${over.id}`, type: 'ai', status: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-09-01T10:00:00.000Z', revision: 1,
    ...over,
});

const detail = (over: Partial<BoardDetailDto> = {}): BoardDetailDto => ({
    board: summary(), flowNodes: [], workflows: [],
    cursor: 7,
    ...over,
});

describe('boardArchiveText', () => {
    it('preserves the start event, payload selection and wait option', () => {
        const call = { startId: 'external', value: 'description' as const, wait: true };
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'task', type: 'call', call, body: 'message' }),
        ] })))!;
        expect(archive.flowNodes[0]).toMatchObject({ type: 'call', call, body: 'message' });
    });

    it('preserves Kiao Ready activation independently of status', () => {
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'boot', type: 'kiao-ready', enabled: true, status: 'done' }),
            flowNode({ id: 'off', type: 'kiao-ready' }),
        ] })))!;
        expect(archive.flowNodes[0]).toMatchObject({ type: 'kiao-ready', enabled: true });
        expect(archive.flowNodes[1].enabled).toBeFalsy();
    });

    it('restores a recurring schedule independently of the original run', () => {
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'wait', type: 'scheduler', at: 'monthly 31 08:00', run: 'active' }),
        ] })))!;
        expect(archive.flowNodes[0].at).toBe('monthly 31 08:00');
        expect(archive.flowNodes[0]).not.toHaveProperty('run');
    });

    it('keeps labels for archived links independently of CEL routes', () => {
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'choice', type: 'exclusive-gateway', onSuccess: { flowNodes: ['left', 'outside'] },
                branchLabels: { left: 'yes', outside: 'no' } }),
            flowNode({ id: 'left', type: 'limiter', onSuccess: { flowNodes: ['end'] }, branchLabels: { end: 'next' } }),
            flowNode({ id: 'end', type: 'shutdown' }),
        ] })))!;
        expect(archive.flowNodes[0].branchLabels).toEqual({ left: 'yes' });
        expect(archive.flowNodes[1].branchLabels).toEqual({ end: 'next' });
    });

    it('writes the board as one marked document, without the revisions and timestamps', () => {
        const text = boardArchiveText(detail({
            board: summary({ name: 'Major', archived: true }),
            flowNodes: [flowNode({ id: 'card-1' })],
        }));

        const parsed = JSON.parse(text) as Record<string, unknown>;
        expect(parsed.kind).toBe(BOARD_ARCHIVE_KIND);
        expect(parsed.version).toBe(BOARD_ARCHIVE_VERSION);
        expect(parsed.name).toBe('Major');
        expect(parsed.archived).toBe(true);
        expect(text).not.toContain('revision');
        expect(text).not.toContain('createdAt');
        expect(text).not.toContain('updatedAt');
        expect(text).not.toContain('cursor');
    });

    it('keeps what a node says and drops what names something outside the board', () => {
        const text = boardArchiveText(detail({
            flowNodes: [flowNode({
                id: 'card-1', title: 'First', type: 'ai', tags: ['majeur'],
                body: 'Do it', criteria: [{ id: 'crit-1', text: 'Done' }], complexity: 3,
                settings: { agent: 'agent-1', effort: 'high', permission: 'manual', folder: '/' },
                spot: { x: 10, y: 20 }, status: 'done', archived: true,
                chat: 'chat-1', run: 'run-1',
                onSuccess: { flowNode: 'card-2', mode: 'continue', compact: true },
                workflow: 'workflow-1',
            })],
        }));

        const parsed = JSON.parse(text) as { flowNodes: Record<string, unknown>[] };
        expect(parsed.flowNodes).toEqual([{
            id: 'card-1', title: 'First', type: 'ai', tags: ['majeur'],
            body: 'Do it', criteria: [{ id: 'crit-1', text: 'Done' }], complexity: 3,
            settings: { agent: 'agent-1', effort: 'high', permission: 'manual', folder: '/' },
            spot: { x: 10, y: 20 }, status: 'done', archived: true,
            onSuccess: { flowNode: 'card-2', mode: 'continue', compact: true },
            workflow: 'workflow-1',
        }]);
    });

    it('carries AI defaults without copying board conversations', () => {
        const aiDefaults = { agent: 'a', harness: 'claude', model: 'haiku', effort: 'medium', permission: 'manual' };
        const text = boardArchiveText(detail({ board: summary({ aiDefaults, chat: 'main', secondaryChats: ['other'] }) }));
        expect(readBoardArchive(text)?.aiDefaults).toEqual(aiDefaults);
        expect(JSON.parse(text)).not.toHaveProperty('chat');
        expect(JSON.parse(text)).not.toHaveProperty('secondaryChats');
    });

    it('names the file after the handle', () => {
        expect(boardArchiveFilename('major')).toBe('major.json');
    });

    it('exports only the connection fields each type uses', () => {
        const parsed = JSON.parse(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'task', type: 'human', onSuccess: { flowNode: 'timer', mode: 'end' } }),
            flowNode({ id: 'timer', type: 'scheduler', onSuccess: { flowNode: 'gateway', mode: 'end' } }),
            flowNode({ id: 'gateway', type: 'gateway', onSuccess: { flowNodes: ['off'], mode: 'end' } }),
            flowNode({ id: 'off', type: 'shutdown', onSuccess: { mode: 'end' } }),
        ] })));
        expect(parsed.version).toBe(BOARD_ARCHIVE_VERSION);
        expect(parsed.flowNodes.map((node: FlowNodeDto) => node.onSuccess)).toEqual([
            { flowNode: 'timer' }, { flowNode: 'gateway' }, { flowNodes: ['off'] }, undefined,
        ]);
    });
});

describe('readBoardArchive', () => {
    it('drops retired flow nodes and links to them when reading older archives', () => {
        const archive = readBoardArchive(JSON.stringify({
            kind: 'kiao-board', version: BOARD_ARCHIVE_VERSION, name: 'Release', workflows: [],
            flowNodes: [
                { id: 'timer', type: 'scheduler', duration: '15m', onSuccess: { flowNode: 'watch' } },
                { id: 'watch', type: 'bitbucket-pr-status', pullRequestId: '42', pullRequestStatus: 'MERGED' },
            ],
        }));
        expect(archive?.flowNodes).toHaveLength(1);
        expect(archive?.flowNodes[0]).toMatchObject({ id: 'timer', type: 'scheduler', duration: '15m' });
        expect(archive?.flowNodes[0].onSuccess).toBeUndefined();
    });

    it('keeps the usage window and the inclusive threshold', () => {
        const fields = {
            id: 'wait', type: 'harness-usage',
            harnessUsage: { harness: 'codex', windowMinutes: 10080, operator: '>=' as const, percent: 100 },
        };
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [flowNode(fields)] })));
        expect(archive?.flowNodes[0]).toMatchObject(fields);
    });

    it('reads back what the export wrote', () => {
        const boardFields = { description: 'Track issues', boardFolder: '/work', files: ['/templates/brief'], values: { issueId: 4 }, valuesType: 'board-schema', status: 'blocked' as const, linkStyle: 'straight' as const };
        const workflowFields = { description: 'Triage an issue', workflowFolder: '{{boardFolder}}/{{context.issueId}}', files: ['/template'], values: { issueId: null }, valuesType: 'workflow-schema' };
        const archive = readBoardArchive(boardArchiveText(detail({
            board: summary({ name: 'Major', ...boardFields }),
            flowNodes: [flowNode({
                id: 'card-1', title: 'First', body: 'Draft ${item:text}', multiPartTemplate: true,
                onSuccess: { flowNode: 'card-2' }, workflow: 'workflow-1',
            }), flowNode({ id: 'card-2', title: 'Second' })],
            workflows: [{ id: 'workflow-1', name: 'Round', createdAt: '', updatedAt: '', revision: 1, ...workflowFields }],
        })));

        expect(archive).toMatchObject({ name: 'Major', ...boardFields });
        expect(archive?.workflows[0]).toMatchObject(workflowFields);
        expect(archive?.flowNodes.map(flowNode => flowNode.id)).toEqual(['card-1', 'card-2']);
        expect(archive?.flowNodes[0].onSuccess).toEqual({ flowNode: 'card-2', mode: 'continue' });
        expect(archive?.flowNodes[0]).toMatchObject({
            workflow: 'workflow-1', body: 'Draft ${item:text}', multiPartTemplate: true,
        });
    });

    it('round-trips the script type alongside its source and execution profile', () => {
        const fields = {
            id: 'check', type: 'system-script', scriptType: 'nodejs' as const,
            script: 'console.log(42)', containerProfile: 'node', timeoutSeconds: 5,
        };
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [flowNode(fields)] })));
        expect(archive?.flowNodes[0]).toMatchObject(fields);
        expect(readBoardArchive(JSON.stringify({ ...archive, flowNodes: [{ ...fields, scriptType: 'unknown' }] }))).toBeNull();
    });

    it('round-trips Value data, schema references and Role fields', () => {
        const uiSchema = { flags: { 'ui:help': 'Select the applicable flags' } };
        const cards: FlowNodeDto[] = [
            flowNode({ id: 'schema', type: 'value', valueType: 'json-schema', value: { type: 'object' }, uiSchema }),
            flowNode({ id: 'input', type: 'value', valueType: 'schema', value: { flags: [false, null] } }),
            flowNode({ id: 'author', type: 'role', roleId: 'editor', roleKind: 'human', people: ['Editor'], description: 'Reviews copy' }),
            flowNode({ id: 'write', inputType: 'review', outputType: 'schema' }),
        ];
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: cards })));
        expect(archive?.flowNodes).toMatchObject([
            { id: 'schema', valueType: 'json-schema', value: { type: 'object' }, uiSchema },
            { id: 'input', valueType: 'schema', value: { flags: [false, null] } },
            { id: 'author', roleId: 'editor', roleKind: 'human', people: ['Editor'], description: 'Reviews copy' },
            { id: 'write', inputType: 'review', outputType: 'schema' },
        ]);
    });

    it.each([
        ['not json at all', 'not a board download'],
        ['another document', JSON.stringify({ kind: 'kiao-flow-nodes', version: 1 })],
        ['another version', JSON.stringify({ kind: BOARD_ARCHIVE_KIND, version: 99, name: 'X' })],
        ['no name', JSON.stringify({ kind: BOARD_ARCHIVE_KIND, version: 1 })],
        ['no lists', JSON.stringify({ kind: BOARD_ARCHIVE_KIND, version: 1, name: 'X' })],
    ])('refuses %s', (_what, text) => {
        expect(readBoardArchive(text)).toBeNull();
    });

    it.each([
        ['an invalid schema link preference', { showSchemaLinks: 'false' }],
        ['an unknown link style', { linkStyle: 'zigzag' }],
        ['a node without an id', { flowNodes: [{ title: 'Nobody' }] }],
        ['a workflow without an id', { workflows: [{ name: 'Nowhere' }] }],
        ['a malformed node', { flowNodes: ['card-1'] }],
    ])('refuses %s', (_what, lists) => {
        const text = JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [], workflows: [], ...lists,
        });
        expect(readBoardArchive(text)).toBeNull();
    });

    it('settles a node downloaded mid-play as interrupted', () => {
        const text = JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [
                { id: 'card-1', title: 'Running', status: 'running' },
                { id: 'card-2', type: 'ai', title: 'Waiting', repeatable: true, status: 'waiting-refresh' },
                { id: 'card-3', title: 'Ready', status: 'ready' },
                { id: 'card-4', title: 'Unknown', status: 'flying' },
            ],
            workflows: [],
        });

        const archive = readBoardArchive(text);
        expect(archive?.flowNodes.map(flowNode => flowNode.status)).toEqual(
            ['ready', 'interrupted', 'ready', 'ready']);
        expect(archive?.flowNodes[1].repeatable).toBe(true);
    });

    it('drops references the file does not hold, keeping the transitions', () => {
        const text = JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [{
                id: 'card-1', title: 'First', body: 'Draft ${item:text}', multiPartTemplate: true,
                onSuccess: { flowNode: 'card-gone', flowNodes: ['card-2', 'card-gone'], mode: 'continue' },
                workflow: 'workflow-gone',
            }, { id: 'card-2', title: 'Second' }],
            workflows: [],
        });

        const archive = readBoardArchive(text);
        expect(archive?.flowNodes[0].onSuccess).toEqual({ flowNodes: ['card-2'], mode: 'continue' });
        expect(archive?.flowNodes[0].workflow).toBeUndefined();
    });
});

/** The store the import replays against: records the calls, mints what the service mints. */
const stubClient = (over: {
    agents?: AgentDto[]; runners?: RunnerDto[]; failOn?: string; taken?: boolean;
} = {}) => {
    const calls: string[] = [];
    const agent = (id: string): AgentDto => ({
        id, name: id, harnesses: ['codex'],
        createdAt: '', updatedAt: '', revision: 1,
    });
    const runner = (id: string): RunnerDto => ({ id, name: id, createdAt: '', updatedAt: '', revision: 1 });
    const fail = (call: string) => {
        if (over.failOn === call) throw new Error(`failed on ${call}`);
    };
    return {
        calls,
        agents: async () => { calls.push('agents'); return over.agents ?? []; },
        runners: async () => { calls.push('runners'); return over.runners ?? []; },
        createBoard: async (name: string, _folder?: string, fields?: Partial<BoardSummary>) => {
            calls.push(`createBoard ${name}`);
            if (over.taken) throw new HybridflowError(409, 'board name is taken');
            return detail({ board: summary({ name, slug: 'imported', ...fields }) });
        },
        createWorkflow: async (_handle: string, grouping: { id?: string; valuesType?: string }) => {
            expect(grouping.valuesType).toBeUndefined();
            calls.push(`createWorkflow ${grouping.id}`);
            fail('createWorkflow');
            return { id: grouping.id } as WorkflowDto;
        },
        createFlowNodes: async (_handle: string, flowNodes: { id?: string }[]) => {
            calls.push(`createFlowNodes ${flowNodes.map(flowNode => flowNode.id).join(',')}`);
            fail('createFlowNodes');
            return [];
        },
        patchBoard: async (_handle: string, patch: Partial<BoardSummary>) => {
            calls.push(`patchBoard ${patch.aiDefaults ? 'aiDefaults' : patch.valuesType}`);
            return summary({ slug: 'imported', ...patch });
        },
        patchWorkflow: async (_handle: string, id: string, patch: { valuesType: string }) => {
            calls.push(`patchWorkflow ${id} ${patch.valuesType}`);
        },
        archiveBoard: async (handle: string, archive: boolean) => {
            calls.push(`archiveBoard ${handle} ${archive}`);
            return summary();
        },
        deleteBoard: async (handle: string) => { calls.push(`deleteBoard ${handle}`); },
        agent, runner,
    };
};

describe('importBoardArchive', () => {
    it('restores the saved display settings on the imported board', async () => {
        const display = { linkStyle: 'lanes' as const, showStatuses: false, showAgents: false, showSchemaLinks: false };
        const archive = readBoardArchive(boardArchiveText(detail({ board: summary(display) })))!;
        const result = await importBoardArchive(stubClient() as never, archive);
        expect(result.board).toMatchObject(display);
    });

    it('restores defaults after the archived tasks and drops an unavailable agent selection', async () => {
        const client = stubClient();
        const archive = readBoardArchive(boardArchiveText(detail({
            board: summary({ aiDefaults: { agent: 'missing', harness: 'claude', model: 'haiku', effort: 'low', permission: 'manual' } }),
            flowNodes: [flowNode({ id: 'existing' })],
        })))!;
        const { board, droppedRefs } = await importBoardArchive(client as never, archive);
        expect(board.aiDefaults).toEqual({ permission: 'manual' });
        expect(droppedRefs).toBe(1);
        expect(client.calls.slice(-2)).toEqual(['createFlowNodes existing', 'patchBoard aiDefaults']);
    });

    it('restores archived links alongside a replacement without treating them as a join', async () => {
        const client = stubClient();
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'old', type: 'start', archived: true, onSuccess: { flowNode: 'task' } }),
            flowNode({ id: 'current', type: 'start', onSuccess: { flowNode: 'task' } }),
            flowNode({ id: 'task', type: 'hybrid' }),
        ] })))!;
        await importBoardArchive(client as never, archive);
        expect(client.calls).toContain('createFlowNodes old,current,task');
    });

    it('refuses an invalid join before creating a board', async () => {
        const client = stubClient();
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'first', onSuccess: { flowNode: 'target', mode: 'end' } }),
            flowNode({ id: 'fork', type: 'gateway', onSuccess: { flowNodes: ['target'] } }),
            flowNode({ id: 'target', type: 'scheduler', duration: '1s' }),
        ] })))!;
        await expect(importBoardArchive(client as never, archive)).rejects.toThrow('one predecessor');
        expect(client.calls).toEqual([]);
    });
    it('creates workflows before their nodes and restores values types after the schemas exist', async () => {
        const client = stubClient();
        const archive = readBoardArchive(boardArchiveText(detail({
            board: summary({ valuesType: 'schema' }),
            flowNodes: [
                flowNode({ id: 'card-1', workflow: 'workflow-1', onSuccess: { flowNode: 'card-2' } }),
                flowNode({ id: 'card-2', workflow: 'workflow-1' }),
                flowNode({ id: 'schema', type: 'value', valueType: 'json-schema', value: { type: 'object' } }),
            ],
            workflows: [{ id: 'workflow-1', name: 'Round', createdAt: '', updatedAt: '', revision: 1, valuesType: 'schema' }],
        })))!;

        const { board, droppedRefs } = await importBoardArchive(client as never, archive);

        expect(board.slug).toBe('imported');
        expect(board.valuesType).toBe('schema');
        expect(droppedRefs).toBe(0);
        expect(client.calls).toEqual([
            'agents', 'runners', 'createBoard Major', 'createWorkflow workflow-1', 'createFlowNodes card-1,card-2,schema',
            'patchBoard schema', 'patchWorkflow workflow-1 schema',
        ]);
    });

    it('keeps startup limited to its selected runner when importing a board', async () => {
        const archive = readBoardArchive(boardArchiveText(detail({ flowNodes: [
            flowNode({ id: 'local', type: 'kiao-ready', enabled: true, settings: { runner: 'lab' } }),
            flowNode({ id: 'gone', type: 'kiao-ready', enabled: true, settings: { runner: 'missing' } }),
            flowNode({ id: 'all', type: 'kiao-ready', enabled: true }),
        ] })))!;
        const client = stubClient({ runners: [stubClient().runner('lab')] });
        const { droppedRefs } = await importBoardArchive({
            ...client,
            createFlowNodes: async (_handle: string, [local, gone, all]: FlowNodeDto[]) => {
                expect(local).toMatchObject({ enabled: true, settings: { runner: 'lab' } });
                expect(gone.enabled).toBeFalsy();
                expect(gone.settings?.runner).toBeUndefined();
                expect(all.enabled).toBe(true);
                return [];
            },
        } as never, archive);
        expect(droppedRefs).toBe(1);
    });

    it('leaves unknown agents and runners unset and says how many', async () => {
        const held = stubClient();
        const client = stubClient({
            agents: [held.agent('agent-here')], runners: [held.runner('runner-here')],
        });
        const seen: { settings?: unknown }[] = [];
        const recording = {
            ...client,
            createFlowNodes: async (handle: string, flowNodes: { id?: string }[]) => {
                for (const flowNode of flowNodes) {
                    seen.push({ settings: (flowNode as { settings?: unknown }).settings });
                }
                return client.createFlowNodes(handle, flowNodes);
            },
        };
        const archive = readBoardArchive(JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [
                {
                    id: 'card-1', title: 'First',
                    settings: { agent: 'agent-here', runner: 'runner-here' },
                },
                {
                    id: 'card-2', title: 'Second',
                    settings: { agent: 'agent-gone', runner: 'runner-gone' },
                },
            ],
            workflows: [],
        }))!;

        const { droppedRefs } = await importBoardArchive(recording as never, archive);

        expect(droppedRefs).toBe(2);
        expect(seen).toContainEqual({ settings: { agent: 'agent-here', runner: 'runner-here' } });
        expect(seen).toContainEqual({ settings: {} });
    });

    it('keeps the archived boards put away', async () => {
        const client = stubClient();
        const archive = readBoardArchive(JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major', archived: true,
            flowNodes: [], workflows: [],
        }))!;

        await importBoardArchive(client as never, archive);

        expect(client.calls).toContain('archiveBoard board-id true');
    });

    it('takes the board with it when the replay fails halfway', async () => {
        const client = stubClient({ failOn: 'createFlowNodes' });
        const archive = readBoardArchive(JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [{ id: 'card-1', title: 'First' }],
            workflows: [],
        }))!;

        await expect(importBoardArchive(client as never, archive))
            .rejects.toThrow('failed on createFlowNodes');
        expect(client.calls).toContain('deleteBoard board-id');
    });

    it('leaves nothing to take when the name is already held', async () => {
        const client = stubClient({ taken: true });
        const archive = readBoardArchive(JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [], workflows: [],
        }))!;

        await expect(importBoardArchive(client as never, archive))
            .rejects.toMatchObject({ status: 409 });
        expect(client.calls).not.toContain('deleteBoard board-id');
    });

    it('imports an empty board without creating nodes', async () => {
        const client = stubClient();
        const archive = readBoardArchive(JSON.stringify({
            kind: BOARD_ARCHIVE_KIND, version: BOARD_ARCHIVE_VERSION, name: 'Major',
            flowNodes: [], workflows: [],
        }))!;

        await importBoardArchive(client as never, archive);

        expect(client.calls).toEqual(['agents', 'runners', 'createBoard Major']);
    });
});
