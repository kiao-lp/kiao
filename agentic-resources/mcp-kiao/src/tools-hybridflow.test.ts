import calls from '../../../testdata/hybridflow/calls.json';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StaticTokenProvider } from './auth.js';
import { WorkerClient } from './files.js';
import { HybridflowApi } from './hybridflow/api.js';
import { registerHybridflowTools } from './tools-hybridflow.js';

// Exercise tools/call through SDK validation, the domain API and HTTP serialization.
// The store owns topology and export validation; its refusals must reach the caller.
describe('hybridflow MCP contract', () => {
    let client: Client;
    let server: McpServer;
    const fetchMock = vi.fn<typeof fetch>();
    const schemaId = '00000000-0000-0000-0000-000000000001';
    const producerId = '00000000-0000-0000-0000-000000000002';
    const consumerId = '00000000-0000-0000-0000-000000000003';
    const workflowId = '00000000-0000-0000-0000-000000000004';
    const settings = {
        agent: 'reviewer', effort: 'high', permission: 'bypassPermissions', folder: '/',
        runner: 'local', extra: { custom: 'preserve me' },
    };

    beforeEach(async () => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        const files = new WorkerClient({
            workerUrl: 'http://worker.test', accessToken: 'turn-token', noAuth: false,
            logDir: '', slowCallMs: 5000,
        }, new StaticTokenProvider('turn-token'));
        server = new McpServer({ name: 'kiao-hybridflow', version: '0.0.1' });
        registerHybridflowTools(server, new HybridflowApi(files));
        client = new Client({ name: 'contract-test', version: '0.0.1' });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    });

    afterEach(async () => {
        await client.close();
        await server.close();
        vi.unstubAllGlobals();
    });

    it('returns portable links in search, lists and both board views and accepts them as targets', async () => {
        const board = { id: schemaId, slug: 'major', name: 'Major' };
        const card = { id: producerId, type: 'note', title: 'Brief' };
        const handle = '/hybridflow/boards/major';
        const id = `${handle}/flow-nodes/${producerId}`;
        const call = async (name: string, args: object, result: object) => {
            fetchMock.mockResolvedValueOnce(Response.json(result));
            const reply = await client.callTool({ name, arguments: { ...args } });
            expect(reply.isError).not.toBe(true);
            return JSON.parse((reply.content as { text: string }[])[0].text);
        };
        expect(await call('board_list', {}, { boards: [board] })).toEqual({ boards: [{ ...board, link: handle }] });
        const hits = [{ kind: 'board', board: 'major', id: board.id }, { kind: 'card', board: 'major', id: card.id }];
        expect(await call('hybridflow_search', { board: handle }, { hits, nextOffset: 2 }))
            .toEqual({ hits: [{ ...hits[0], link: handle }, { ...hits[1], link: id }], nextOffset: 2 });
        expect(fetchMock.mock.lastCall![0]).toContain('board=major');
        for (const view of ['outline', 'full']) {
            const result = await call('board_get', { handle, view }, { board, flowNodes: [card], workflows: [] });
            expect(result.board.link).toBe(handle);
            expect((result.cards ?? result.flowNodes)[0].link).toBe(id);
            expect(fetchMock.mock.lastCall![0]).toBe('http://worker.test/hybridflow-runner/boards/major');
        }
        expect(await call('board_get_card', { id }, card)).toEqual({ ...card, link: id });
        expect(fetchMock.mock.lastCall![0]).toBe(`http://worker.test/hybridflow-runner/boards/major/flow-nodes/${producerId}`);
        await call('board_patch_card', { id, patch: { title: 'Next' }, ifMatch: 4 }, card);
        expect(JSON.parse(fetchMock.mock.lastCall![1]!.body as string)).toEqual({ title: 'Next' });
        await call('run_start', { id }, { run: null });
        expect(JSON.parse(fetchMock.mock.lastCall![1]!.body as string)).toEqual({ path: 'major', flowNodeId: producerId });
    });

    it('rejects unknown, incomplete and conflicting destinations before any request', async () => {
        const handle = '/hybridflow/boards/major';
        for (const value of [handle, `${handle}/flow-nodes/`, '/tasks/old', `${handle}/flow-nodes/a/extra`, 'missing-board']) {
            expect((await client.callTool({ name: 'board_get_card', arguments: { id: value } })).isError).toBe(true);
        }
        const id = `${handle}/flow-nodes/${producerId}`;
        for (const value of [id, '/boards/major', '/hybridflow/boards/..']) {
            expect((await client.callTool({ name: 'board_delete', arguments: { handle: value } })).isError).toBe(true);
        }
        expect((await client.callTool({ name: 'board_patch_card',
            arguments: { id, handle: 'minor', patch: { title: 'Wrong' } } })).isError).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('creates, edits, runs, reads, reviews and removes a named card test', async () => {
        const base = `http://worker.test/hybridflow-runner/boards/major/flow-nodes/${producerId}`;
        const id = `/hybridflow/boards/major/flow-nodes/${producerId}`;
        let card: { id: string; revision: number; containerProfile: string; tests: unknown[] } = {
            id: producerId, revision: 1, containerProfile: 'python-review', tests: [],
        };
        const attempt = { id: 'attempt-1', state: 'passed' };
        fetchMock.mockImplementation(async (url, init) => {
            const path = String(url).slice(base.length);
            if (path === '' && init?.method === 'PATCH') {
                expect(new Headers(init.headers).get('If-Match')).toBe(String(card.revision));
                card = { ...card, ...JSON.parse(String(init.body)), revision: card.revision + 1 };
            }
            if (!path) return Response.json(card);
            if (path.endsWith('/run')) {
                expect(JSON.parse(String(init?.body))).toEqual({ revision: 3, containerProfile: '' });
                return Response.json({ ...attempt, state: 'running' }, { status: 202 });
            }
            if (path.endsWith('/verdict')) {
                const review = JSON.parse(String(init?.body));
                expect(review).toEqual({ attemptId: attempt.id, verdict: 'passed', note: 'Checked.' });
                return Response.json({ ...attempt, review });
            }
            return Response.json({ definition: card.tests[0], containerProfile: '', attempt, stale: false });
        });
        const call = async (name: string, args: object = {}) => {
            const result = await client.callTool({ name, arguments: { id, ...args } });
            expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
            return JSON.parse((result.content as { text: string }[])[0].text);
        };
        const definition = { name: 'Zero', input: null, expect: { output: null, exitCode: 0, cel: ['exitCode == 0'], schema: true } };
        const created = await call('board_put_test', { definition });
        const testId = created.definition.id;
        expect(created.definition).toEqual({ ...definition, id: testId });
        expect((await call('board_list_tests')).tests[0].containerProfile).toBe('python-review');
        await call('board_put_test', { testId, definition: { ...definition, containerProfile: '' }, ifMatch: 2 });
        expect((await call('board_run_test', { testId, ifMatch: 3, containerProfile: '' })).state).toBe('running');
        expect((await call('board_get_test', { testId })).attempt).toEqual(attempt);
        expect((await call('board_review_test', { testId, attemptId: attempt.id, verdict: 'passed', note: 'Checked.' })).review.verdict).toBe('passed');
        expect(await call('board_delete_test', { testId })).toMatchObject({ deleted: testId });
        expect((await call('board_list_tests')).tests).toEqual([]);
    });

    it('starts, reads and compares historical campaigns through the worker', async () => {
        const id = '/hybridflow/boards/review/flow-nodes/' + consumerId;
        const campaignId = 'baseline';
        const campaign = { id: campaignId, state: 'running', variants: [{ id: 'card', label: 'Card configuration' }] };
        const call = async (name: string, args: object, data: unknown, expectedPath: string, body?: object) => {
            fetchMock.mockResolvedValueOnce(Response.json(data));
            const result = await client.callTool({ name, arguments: { id, ...args } });
            expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
            expect(JSON.parse((result.content as { text: string }[])[0].text)).toEqual(data);
            const [url, init] = fetchMock.mock.calls.at(-1)!;
            expect(String(url)).toContain('/boards/review/flow-nodes/' + consumerId + expectedPath);
            expect(init?.method).toBe(body ? 'POST' : 'GET');
            if (body) expect(JSON.parse(String(init?.body))).toEqual(body);
        };
        const requested = {
            testIds: ['example'], repetitions: 3, variants: [{ model: 'fixture/model', agentCommit: 'a'.repeat(40) }],
            evaluator: { agentId: 'reviewer', harness: 'pi' },
        };
        await call('board_start_test_campaign', { ...requested, ifMatch: 5 }, campaign, '/test-campaigns', { ...requested, revision: 5 });
        await call('board_list_test_campaigns', { before: 7 }, { campaigns: [campaign] }, '/test-campaigns?before=7');
        await call('board_get_test_campaign', { campaignId }, { ...campaign, attempts: [{ id: 'trial' }] }, '/test-campaigns/' + campaignId);
        await call('board_get_test_attempt', { attemptId: 'trial' }, { id: 'trial', state: 'passed' }, '/test-attempts/trial');
        const comparison = { baseline: { campaignId, variantId: 'card' }, candidate: { campaignId, variantId: '1' }, verdict: 'automatic' };
        await call('board_compare_test_campaigns', comparison, { tests: [{ id: 'example', regression: true }] }, '/test-comparison', comparison);
    });

    it('previews sizes without writing and applies the reviewed size and spot together', async () => {
        const spot = { x: 60, y: 24 };
        const size = { w: 176 };
        const preview = { cards: [consumerId], measuredHeights: { [consumerId]: 95 },
            proposed: { [consumerId]: spot }, proposedSizes: { [consumerId]: size } };
        const report = { before: { cards: [] }, after: { cards: [{ id: consumerId, ...spot, w: 176, h: 108 }] } };
        fetchMock.mockResolvedValueOnce(Response.json(report));
        const result = await client.callTool({ name: 'board_geometry', arguments: { handle: 'review', ...preview } });
        expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(report) }]);
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toContain('/boards/review/geometry');
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual(preview);
        const moves = [{ id: consumerId, ifMatch: 3, spot, size }];
        fetchMock.mockResolvedValueOnce(Response.json({ placed: 1 }));
        await client.callTool({ name: 'board_layout', arguments: { handle: 'review', action: 'apply', moves } });
        expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
        expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ moves });
    });

    it('spaces lanes from measured and stored edges and refuses mixed revisions', async () => {
        const flowNodes = [
            { id: schemaId, revision: 2, type: 'note', spot: { x: 0, y: 100 }, workflow: 'outside' },
            { id: producerId, revision: 1, workflow: workflowId, onSuccess: { flowNode: consumerId } },
            { id: consumerId, revision: 1, workflow: workflowId },
        ];
        const board = { board: {}, workflows: [{ id: workflowId }], flowNodes };
        const cards = flowNodes.map((n, i) => ({ id: n.id, revision: n.revision, w: [360, 161, 200][i], h: [219, 75, 112][i] }));
        fetchMock.mockImplementation(async url => Response.json(String(url).endsWith('/geometry')
            ? { before: { cards, estimatedCards: [] } } : board));
        const args = { action: 'plan', handle: 'review', workflow: workflowId, columnGap: 20, rowGap: 8,
            measuredHeights: { [schemaId]: 219 } };
        const plan = await client.callTool({ name: 'board_layout', arguments: args });
        const y = 100 + 219 + 16 + 32 + 8;
        expect(plan.content).toEqual([{ type: 'text', text: JSON.stringify({ moves: [
            { id: producerId, ifMatch: 1, spot: { x: 48, y } },
            { id: consumerId, ifMatch: 1, spot: { x: 48 + 161 + 20, y } },
        ], estimatedCards: [] }) }]);
        const all = await client.callTool({ name: 'board_layout', arguments: { action: 'plan', handle: 'review', columnGap: 20 } });
        const text = (all.content as { text: string }[])[0].text;
        expect(JSON.parse(text).moves).toContainEqual({
            id: consumerId, ifMatch: 1, spot: { x: 48 + 161 + 20, y: 48 + 219 + 16 + 32 + 28 },
        });
        cards[0].revision++;
        const conflict = await client.callTool({ name: 'board_layout', arguments: { ...args, action: 'apply' } });
        expect(conflict.isError).toBe(true);
        expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    });

    it('copies portable board JSON and pastes it by payload or source handle', async () => {
        const clipboard = {
            kind: 'kiao-board', version: 2, name: 'Review', description: 'Terms and conditions',
            values: { nested: [false, null, 0] }, workflows: [{ id: workflowId, name: '', values: { obj: {} } }],
            flowNodes: [{ id: consumerId, workflow: workflowId, type: 'value', value: [null, false] }],
        };
        const source = 'terms/review';
        const name = 'Another review';
        for (const args of [{ clipboard, name }, { source, name }]) {
            fetchMock.mockReset();
            fetchMock.mockResolvedValueOnce(Response.json(clipboard)).mockResolvedValueOnce(Response.json({ board: { name, slug: 'another-review' } }));
            if ('clipboard' in args) {
                const result = await client.callTool({ name: 'board_copy', arguments: { handle: source } });
                expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(clipboard) }]);
            }
            const pasted = await client.callTool({ name: 'board_paste', arguments: args });
            expect(pasted.isError).not.toBe(true);
            expect(fetchMock.mock.calls[0][0]).toBe('http://worker.test/hybridflow-runner/boards/terms%2Freview/clipboard');
            expect(fetchMock.mock.calls[1][0]).toBe('http://worker.test/hybridflow-runner/boards/clipboard');
            expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({
                clipboard: 'source' in args ? JSON.stringify(clipboard) : clipboard, name,
            });
        }
        fetchMock.mockClear();
        for (const args of [{}, { source, clipboard }, { clipboard: { ...clipboard, version: 99 } }]) {
            expect((await client.callTool({ name: 'board_paste', arguments: args })).isError).toBe(true);
        }
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([{ harness: 'codex' }, { harnesses: ['codex', 'vibe'] }])('retains import-only and remote initialization options with %j', async fields => {
        const args = { repository: 'https://example.org/reviewer.git', importOnly: true, ...fields };
        fetchMock.mockResolvedValueOnce(Response.json({ id: 'reviewer' }));
        const result = await client.callTool({ name: 'agent_create', arguments: args });
        expect(result.isError).toBeFalsy();
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual(args);
    });

    it('resolves batch references in one validation request and names a missing target before any write', async () => {
        const cards = [
            {
                key: 'gate',
                type: 'exclusive-gateway',
                onSuccess: { flowNodes: ['@review'] },
                routes: [{ condition: 'true', flowNode: '@review' }],
            },
            { key: 'review', type: 'human', inputType: '@schema', outputType: '@schema' },
            { key: 'schema', type: 'value', valueType: 'json-schema', value: { type: 'object' } },
        ];
        fetchMock.mockResolvedValueOnce(Response.json({ validated: 3 }));
        const args = { handle: 'reviews', flowNodes: cards, validateOnly: true };
        const valid = await client.callTool({ name: 'board_add_cards', arguments: args });
        expect(valid.isError).toBeFalsy();
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toContain('/boards/reviews/flow-nodes?validate=1');
        const {
            flowNodes: [gate, task, schema],
        } = JSON.parse(init!.body as string);
        expect(gate.routes[0].flowNode).toBe(task.id);
        expect(gate.onSuccess.flowNodes).toEqual([task.id]);
        expect(task.inputType).toBe(schema.id);
        expect(task.outputType).toBe(schema.id);
        expect(gate).not.toHaveProperty('key');
        const broken = await client.callTool({
            name: 'board_add_cards',
            arguments: { ...args, flowNodes: cards.slice(0, 2) },
        });
        expect(broken.isError).toBe(true);
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('previews multipart choices and refuses a stale or unfilled template without a write', async () => {
        const body = [
            '## Root',
            '### textTemplate',
            '```text',
            'Check ${format} for ${project}.',
            '```',
            '## Format',
            '### defaultText',
            '```text',
            'all files',
            '```',
            '### textTemplate',
            '```text',
            '${doc:file.name}',
            '```',
        ].join('\n');
        const clip = {
            workflow: { id: workflowId, name: 'Review' },
            flowNodes: [{ id: producerId, type: 'human', title: 'Task', body, multiPartTemplate: true }],
        };
        const args = { source: 'patterns', workflow: workflowId, destination: 'reviews' };
        const call = async (extra: Record<string, unknown> = {}) => {
            fetchMock.mockResolvedValueOnce(Response.json(clip));
            return client.callTool({ name: 'board_instantiate', arguments: { ...args, ...extra } });
        };
        const preview = await call({ preview: true });
        const report = JSON.parse((preview.content as { text: string }[])[0].text);
        expect(report.missing).toContain('project');
        expect(report).not.toHaveProperty('rendered');
        const { field, choices } = report.sections[0];
        const selected = await call({
            preview: true,
            includeRendered: true,
            sections: { [field]: choices },
            answers: {
                project: 'Atlas',
                doc: { type: 'file', value: '/review.md', object: { name: 'review.md' } },
            },
        });
        const filled = JSON.parse((selected.content as { text: string }[])[0].text);
        expect(filled.missing).toEqual([]);
        expect(filled.rendered[field]).toBe('Check review.md for Atlas.');
        expect((await call({})).isError).toBe(true);
        expect((await call({ ifSource: 'stale' })).isError).toBe(true);
        expect(fetchMock.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    });

    it.each(['human', 'hybrid'])('checks the contract and revision before recording a null %s result', async (type) => {
        const details = { type, status: 'todo', outputType: schemaId, revision: 7 };
        const args = { handle: 'reviews', id: consumerId, ifMatch: 7, output: null };
        fetchMock.mockResolvedValueOnce(Response.json({ ...details, issues: ['output does not match'] }));
        expect((await client.callTool({ name: 'board_submit_human', arguments: args })).isError).toBe(true);
        expect(fetchMock).toHaveBeenCalledOnce();
        fetchMock.mockResolvedValueOnce(Response.json({ ...details, issues: [] }));
        fetchMock.mockResolvedValueOnce(Response.json({ id: consumerId, status: 'done', revision: 8 }));
        const result = await client.callTool({ name: 'board_submit_human', arguments: args });
        expect(result.isError).toBeFalsy();
        const [, init] = fetchMock.mock.calls[2];
        expect(new Headers(init?.headers).get('If-Match')).toBe('7');
        expect(JSON.parse(init!.body as string)).toEqual({ status: 'done', output: null });
    });

    it.each([
        ['board_patch', { handle: 'reviews' }, { boardFolder: '/reviews' }],
        ['workflow_patch', { handle: 'reviews', id: workflowId }, { workflowFolder: '{{boardFolder}}/{{context.issueId}}' }],
    ] as const)('preserves the context fields and revision of %s', async (name, address, folder) => {
        const patch = { ...folder, description: 'When to review contracts', files: [], setValues: { issueId: null, enabled: false }, removeValues: ['old'] };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        const result = await client.callTool({ name, arguments: { ...address, ...patch, ifMatch: 7 } });
        expect(result.isError).toBeFalsy();
        const request = fetchMock.mock.calls[0][1]!;
        expect(JSON.parse(request.body as string)).toEqual(patch);
        expect(new Headers(request.headers).get('If-Match')).toBe('7');
    });

    it('lists schema values from other boards without changing their JSON', async () => {
        const catalogue = { schemaValues: [{
            id: schemaId, title: 'Message', boardSlug: 'types', boardName: 'Types',
            value: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
        }] };
        fetchMock.mockResolvedValueOnce(Response.json(catalogue));

        const result = await client.callTool({ name: 'board_schema_values', arguments: {} });

        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock).toHaveBeenCalledWith('http://worker.test/hybridflow-runner/schema-values', {
            method: 'GET', headers: { Authorization: 'Bearer turn-token' }, body: undefined,
        });
        expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(catalogue) }] });
    });

    it('copies and pastes the workflow clipboard through the board proxy', async () => {
        const values = { phase: { steps: [false, null] }, ['__proto__']: 'a shared value' };
        const clipboard = {
            kind: 'kiao-workflow', version: 1, workflow: { name: 'Review', description: 'Plan quarterly reviews', values },
            flowNodes: [
                { id: producerId, type: 'ai', onSuccess: { flowNode: consumerId },
                    settings: { ...settings, harness: 'pi', profileId: 'profile' }, size: { w: 240, h: 200 } },
                { id: consumerId, type: 'human', body: 'Read {{input}}.' },
            ],
        };
        const created = { workflow: { id: 'second-workflow', name: 'Review', values }, flowNodes: [] };
        fetchMock.mockResolvedValueOnce(Response.json(clipboard)).mockResolvedValueOnce(Response.json(created, { status: 201 }));

        const copied = await client.callTool({ name: 'workflow_copy', arguments: { handle: 'source', id: 'first-workflow' } });
        const spot = { x: 100, y: 40 };
        const pasted = await client.callTool({ name: 'workflow_paste', arguments: { handle: 'target', clipboard, spot } });

        expect(copied).toEqual({ content: [{ type: 'text', text: JSON.stringify(clipboard) }] });
        expect(pasted).toEqual({ content: [{ type: 'text', text: JSON.stringify(created) }] });
        expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
            ['http://worker.test/hybridflow-runner/boards/source/workflows/first-workflow/clipboard', 'GET'],
            ['http://worker.test/hybridflow-runner/boards/target/workflows/clipboard', 'POST'],
        ]);
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ clipboard, spot });
    });

    it('creates schema values, typed values and a producer/consumer chain in one batch', async () => {
        const flowNodes = [
            {
                id: schemaId, title: 'Message schema', type: 'value', valueType: 'json-schema',
                value: {
                    $defs: { message: { type: 'string' } }, type: 'object',
                    properties: { message: { $ref: '#/$defs/message' } },
                    required: ['message'], additionalProperties: false,
                },
            },
            { title: 'Example', type: 'value', valueType: schemaId, value: { message: 'hello' } },
            {
                id: producerId, title: 'Write', type: 'ai', outputType: schemaId, settings, workflow: workflowId,
                body: 'Write the result.\n```currentWokflow.message\nReady for review\n```',
                onSuccess: { flowNode: consumerId, mode: 'end', compact: false },
            },
            {
                id: consumerId, title: 'Review', type: 'ai', settings, workflow: workflowId,
                body: 'Review {{input.message}} and {{input.items.0}}. Status is {{workflow.message}}.',
                criteria: [{ text: 'Check {{input.person.name}} against {{input}}.' }],
            },
        ];
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes }));

        const result = await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });

        expect(result.isError).not.toBe(true);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock).toHaveBeenCalledWith('http://worker.test/hybridflow-runner/boards/major/flow-nodes', {
            method: 'POST', headers: { Authorization: 'Bearer turn-token', 'Content-Type': 'application/json' },
            body: expect.any(String),
        });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });
    });

    it.each([null, false, true, 0, '', [], { nested: [null, false, { output: 'data', type: 'string' }] }])(
        'preserves the JSON value %j on creation and patch', async (value) => {
            const flowNodes = [{ title: 'Value', type: 'value', value }];
            fetchMock.mockResolvedValueOnce(Response.json({ flowNodes }));
            fetchMock.mockResolvedValueOnce(Response.json({ value }));

            const created = await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
            const patched = await client.callTool({
                name: 'board_patch_card', arguments: { handle: 'major', id: 'value', patch: { value } },
            });

            expect(created.isError).not.toBe(true);
            expect(patched.isError).not.toBe(true);
            expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });
            expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ value });
        },
    );

    it('sets and clears inputType and outputType without dropping revision or settings extensions', async () => {
        for (const patch of [{ inputType: schemaId, settings }, { inputType: '' }, { outputType: schemaId }, { outputType: '' }, { valueType: '' }]) {
            fetchMock.mockResolvedValueOnce(Response.json(patch));
            const result = await client.callTool({
                name: 'board_patch_card', arguments: { handle: 'major', id: 'card', patch, ifMatch: 7 },
            });
            expect(result.isError).not.toBe(true);
            expect(fetchMock).toHaveBeenLastCalledWith('http://worker.test/hybridflow-runner/boards/major/flow-nodes/card', {
                method: 'PATCH',
                headers: { Authorization: 'Bearer turn-token', 'Content-Type': 'application/json', 'If-Match': '7' },
                body: expect.any(String),
            });
            expect(JSON.parse(fetchMock.mock.lastCall![1]!.body as string)).toEqual(patch);
        }
    });

    it('returns read-only structured output, including null and false', async () => {
        for (const output of [{ message: 'hello', items: [1, null, false] }, null, false]) {
            const card = { id: 'producer', type: 'ai', outputType: schemaId, output, revision: 4 };
            fetchMock.mockResolvedValueOnce(Response.json(card));
            const result = await client.callTool({ name: 'board_get_card', arguments: { handle: 'major', id: 'producer' } });
            expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify({ ...card, link: '/hybridflow/boards/major/flow-nodes/producer' }) }] });
        }
    });

    it('returns saved workflow values in workflow and board reads', async () => {
        const workflow = {
            id: workflowId, name: 'Review', revision: 4,
            values: { message: 'Ready for review', verdict: { approved: false, revisions: [null, 0] } },
        };
        const board = { board: { slug: 'major' }, workflows: [workflow], flowNodes: [{ id: consumerId, workflow: workflowId }] };
        fetchMock.mockResolvedValueOnce(Response.json(workflow)).mockResolvedValueOnce(Response.json(board));

        const readWorkflow = await client.callTool({ name: 'workflow_get', arguments: { handle: 'major', id: workflowId } });
        const readBoard = await client.callTool({ name: 'board_get', arguments: { handle: 'major' } });

        expect(readWorkflow).toEqual({ content: [{ type: 'text', text: JSON.stringify(workflow) }] });
        expect(JSON.parse((readBoard.content as { text: string }[])[0].text)).toMatchObject(board);
        expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
            [`http://worker.test/hybridflow-runner/boards/major/workflows/${workflowId}`, 'GET'],
            ['http://worker.test/hybridflow-runner/boards/major', 'GET'],
        ]);
    });

    it('forwards gateway branches and explicit unlink requests', async () => {
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: {
            handle: 'major', id: 'gateway', patch: { onSuccess: { flowNodes: ['left', 'right'] } },
        } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ onSuccess: { flowNodes: ['left', 'right'] } });

        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_chain_card', arguments: { handle: 'major', id: 'gateway', flowNode: '' } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ flowNode: '' });
    });

    it('forwards a Start event and its successor', async () => {
        const flowNodes = [{ type: 'start', onSuccess: { flowNode: consumerId } }];
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });
    });

    it.each(['human', 'hybrid'])('creates, reads and clears the assignee of a %s task', async (type) => {
        const handle = 'review';
        const card = { id: producerId, type, assignee: 'Équipe de validation' };
        const patch = { assignee: '' };
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes: [card] }));
        fetchMock.mockResolvedValueOnce(Response.json(card));
        fetchMock.mockResolvedValueOnce(Response.json({ id: producerId, type }));

        const created = await client.callTool({ name: 'board_add_cards', arguments: { handle, flowNodes: [card] } });
        const read = await client.callTool({ name: 'board_get_card', arguments: { handle, id: producerId } });
        const cleared = await client.callTool({
            name: 'board_patch_card', arguments: { handle, id: producerId, patch, ifMatch: 4 },
        });

        expect(created.isError).not.toBe(true);
        expect(read.content).toEqual([{ type: 'text', text: JSON.stringify({ ...card, link: `/hybridflow/boards/review/flow-nodes/${producerId}` }) }]);
        expect(cleared.isError).not.toBe(true);
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes: [card] });
        expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual(patch);
        expect(fetchMock.mock.calls[2][1]?.headers).toMatchObject({ 'If-Match': '4' });
    });

    it('creates and edits system scripts with exit code routes', async () => {
        const handle = 'major';
        const flowNodes = [{
            type: 'system-script', script: 'printf "check\\n"\nexit 7\n', timeoutSeconds: 5,
            onSuccess: { flowNodes: [consumerId] }, routes: [{ condition: '7', flowNode: consumerId }],
        }];
        const patch = { script: 'exit 3\n', timeoutSeconds: 10, routes: [{ condition: '3', flowNode: consumerId }] };
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes: [{ id: producerId, ...flowNodes[0] }] }));
        fetchMock.mockResolvedValueOnce(Response.json({ id: producerId, ...patch }));

        const created = await client.callTool({ name: 'board_add_cards', arguments: { handle, flowNodes } });
        const edited = await client.callTool({
            name: 'board_patch_card', arguments: { handle, id: producerId, patch, ifMatch: 4 },
        });

        expect(created.isError).not.toBe(true);
        expect(edited.isError).not.toBe(true);
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
        expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ 'If-Match': '4' });
    });

    it('preserves script interpreters, profiles and variables on creation and patch', async () => {
        const handle = 'major';
        const flowNodes = [{
            type: 'system-script', scriptType: 'python', script: 'print(1)', workingFolder: '/reports',
            containerProfile: 'python-analytics', environment: { REPORT: '{{board.name}}' },
        }];
        const patch = { scriptType: 'nodejs', script: 'console.log(1)', containerProfile: '', environment: {} };
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes: [{ id: producerId, ...flowNodes[0] }] }));
        fetchMock.mockResolvedValueOnce(Response.json({ id: producerId, ...patch }));
        const created = await client.callTool({ name: 'board_add_cards', arguments: { handle, flowNodes } });
        const edited = await client.callTool({
            name: 'board_patch_card', arguments: { handle, id: producerId, patch, ifMatch: 4 },
        });
        expect(created.isError).not.toBe(true);
        expect(edited.isError).not.toBe(true);
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('rejects an unsupported script interpreter before submission', async () => {
        const flowNodes = [{ type: 'system-script', scriptType: 'unknown', script: 'exit 0' }];
        const result = await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(result.isError).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('ignores archived cards when checking batch links and keeps their stored IDs', async () => {
        const flowNodes = [
            { type: 'system-script', onSuccess: { flowNodes: ['@old', '@current'] } },
            { key: 'old', id: producerId, type: 'human', archived: true },
            { key: 'current', id: consumerId, type: 'human' },
        ];
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes: [] }));
        const created = await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(created.isError).not.toBe(true);
        const posted = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
        expect(posted.flowNodes[0].onSuccess.flowNodes).toEqual([producerId, consumerId]);
    });

    it('rejects a system script with multiple successors before creating it', async () => {
        const flowNodes = [{ type: 'system-script', onSuccess: { flowNodes: [consumerId, producerId] } }];
        const result = await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(result.isError).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('tracks a delegated run and stops it by the original id', async () => {
        const run = { id: 'origin', runnerId: 'B', remoteRunId: 'segment', state: 'playing', flowNodeId: producerId };
        fetchMock.mockResolvedValueOnce(Response.json({ run }))
            .mockResolvedValueOnce(Response.json({ runs: [run] }))
            .mockResolvedValueOnce(new Response(null, { status: 204 }));
        const start = await client.callTool({ name: 'run_start', arguments: { handle: 'major', id: producerId } });
        expect(start.content).toEqual([{ type: 'text', text: JSON.stringify({ run }) }]);
        const inspect = await client.callTool({ name: 'run_inspect', arguments: { id: run.id } });
        expect(inspect.content).toEqual([{ type: 'text', text: JSON.stringify(run) }]);
        await client.callTool({ name: 'run_control', arguments: { id: run.id, action: 'stop' } });
        expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual({ runId: 'origin' });
    });

    it('reads recorded system script logs through the worker', async () => {
        const id = 'run-1796100000000-1234';
        const logs = { scripts: [{
            at: '2026-12-01T08:00:00Z', flowNode: producerId, result: 'exited', exitCode: 0,
            runnerId: 'B', stdout: 'check\n', stderr: 'note\n', stderrTruncated: true,
        }] };
        fetchMock.mockResolvedValueOnce(Response.json(logs));
        fetchMock.mockResolvedValueOnce(Response.json({ error: 'the run log is no longer available' }, { status: 404 }));

        const result = await client.callTool({ name: 'run_script_logs', arguments: { id } });
        const expired = await client.callTool({ name: 'run_script_logs', arguments: { id } });

        expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(logs) }] });
        expect(expired).toMatchObject({
            isError: true, content: [{ text: expect.stringContaining('the run log is no longer available') }],
        });
        expect(fetchMock).toHaveBeenLastCalledWith(`http://worker.test/hybridflow-runner/chain-runs/${id}/script-logs`,
            expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer turn-token' } }));
    });

    it('forwards exclusive gateway routes in order', async () => {
        const routes = [{ condition: 'input.approved && currentWokflow.verdict.approved', flowNode: 'left' },
            { condition: 'true', flowNode: 'right' }];
        const flowNodes = [{ type: 'exclusive-gateway', workflow: workflowId, onSuccess: { flowNodes: ['left', 'right'] }, routes }];
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        const patch = { routes: [...routes].reverse() };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'gateway', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('sets the limiter maximum and branches and can reset its counter', async () => {
        const flowNodes = [{ type: 'limiter', maxPasses: 0, onSuccess: { flowNodes: ['left', 'right'] } }];
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        const patch = { resetPasses: true };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'limiter', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('sends Call options and resolves local start events without adding a successor link', async () => {
        const local = { type: 'call', call: { startId: '@entry', value: 'input', wait: true } };
        const entry = { type: 'start', id: producerId };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: {
            handle: 'major', flowNodes: [...calls, local, { ...entry, key: 'entry' }],
        } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
            flowNodes: [...calls, { ...local, call: { ...local.call, startId: producerId } }, entry],
        });
        const patch = { call: { startId: consumerId, value: 'description', wait: false } };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'caller', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('pins a Kiao Ready event and can clear the runner and disable it', async () => {
        const flowNodes = [{ type: 'kiao-ready', enabled: true, settings: { runner: 'lab' }, onSuccess: { flowNode: consumerId } }];
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        const patch = { enabled: false, settings: {} };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'boot', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('sends recurring Scheduler rules on creation and edit', async () => {
        const flowNodes = [{ type: 'scheduler', at: 'weekly Mon 09:00' }];
        const patch = { at: 'monthly 31 17:00' };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'wait', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('forwards repeatability on creation and when a patch turns it off', async () => {
        const flowNodes = [{ type: 'ai', repeatable: true }];
        fetchMock.mockResolvedValueOnce(Response.json({ flowNodes: [] }));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        const patch = { repeatable: false };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'review', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('creates and edits harness usage events', async () => {
        const flowNodes = [{ type: 'harness-usage', harnessUsage: { harness: 'codex', windowMinutes: 300, operator: '<=', percent: 0 } }];
        const patch = { harnessUsage: { harness: 'claude', windowMinutes: 10080, operator: '>=', percent: 100 } };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'wait', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it('creates a role with a description and edits its fields', async () => {
        const flowNodes = [{
            type: 'role', title: 'Reviewers', roleId: 'reviewers', people: ['Alex Rivera', 'Sam Lee'],
            description: 'Review changes before release.',
        }];
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_add_cards', arguments: { handle: 'major', flowNodes } });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ flowNodes });

        const patch = { roleId: 'editors', people: [], description: '' };
        fetchMock.mockResolvedValueOnce(Response.json({}));
        await client.callTool({ name: 'board_patch_card', arguments: { handle: 'major', id: 'reviewers', patch } });
        expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual(patch);
    });

    it.each([
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'start', enabled: true }] }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'human', call: { startId: consumerId } }] }],
        ['board_patch_card', { handle: 'major', id: 'caller', patch: { call: { value: 'output' } } }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'scheduler', harnessUsage: { percent: 50 } }] }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'harness-usage', harnessUsage: { windowMinutes: 300 } }] }],
        ['board_patch_card', { handle: 'major', id: 'wait', patch: { harnessUsage: { percent: 101 } } }],
        ['board_patch_card', { handle: 'major', id: 'wait', patch: { harnessUsage: { operator: '>' } } }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'ai', output: { message: 'forged' } }] }],
        ['board_patch_card', { handle: 'major', id: 'card', patch: { output: { message: 'forged' }, body: 'Keep' } }],
        ['board_patch_card', { handle: 'major', id: 'card', patch: { output_type: schemaId, body: 'Keep' } }],
        ['board_patch_card', { handle: 'major', id: 'limiter', patch: { remainingPasses: 3 } }],
        ['board_patch_card', { handle: 'major', id: 'card', patch: { settings: { ...settings, effrot: 'max' } } }],
        ['board_patch_card', { handle: 'major', id: 'card', patch: { onSuccess: { flow_node: 'next', mode: 'continue' } } }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'ai', criteria: [{ text: 'Done', checked: true }] }] }],
    ])('rejects invalid or read-only fields in %s before any HTTP write', async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
    });


    it.each([
        ['board_chain_card', { handle: 'major', id: 'source', flowNode: 'occupied' }],
        ['board_patch_card', { handle: 'major', id: 'source', patch: { onSuccess: { flowNode: 'occupied' } } }],
        ['board_add_cards', { handle: 'major', flowNodes: [{ type: 'ai', onSuccess: { flowNode: 'occupied' } }] }],
    ])('carries connection refusals from %s back to the model', async (name, args) => {
        const reason = 'card "Review" can have only one predecessor; use a gateway to join branches';
        fetchMock.mockResolvedValueOnce(Response.json({ error: reason }, { status: 400 }));

        const result = await client.callTool({ name, arguments: args });

        expect(result.isError).toBe(true);
        expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining(reason) }]);
        expect(fetchMock).toHaveBeenCalledOnce();
    });
});
