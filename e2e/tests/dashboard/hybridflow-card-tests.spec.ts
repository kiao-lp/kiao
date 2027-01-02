import { resolve } from 'node:path';
import { expect, resetViewState, test, workerApi, type APIRequestContext, type Page } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';

const runner = () => `${workerApi()}/hybridflow-runner`;
const openTests = async (page: Page, request: APIRequestContext, slug: string, id: string) => {
    const viewState = {
        version: 1, folders: {}, files: {},
        global: { toolBars: { off: [], width: {}, secondCentralArea: false,
            placement: { 'hybridflow-ui-flow-node': 'right' }, selected: { right: 'hybridflow-ui-flow-node' } } },
    };
    for (const name of ['dashboard-view-state', 'dashboard-view-state-small']) {
        const setup = await request.put(`${workerApi()}/config/${name}.json`, { data: viewState });
        expect(setup.ok()).toBe(true);
    }
    await page.goto(`hybridflow/boards/${slug}/flow-nodes/${id}`);
    const panel = page.getByTestId('flow-node-panel');
    await expect(panel.getByRole('tab', { name: 'Tests', exact: true })).toBeVisible();
    const tabs = await panel.getByRole('tab').allTextContents();
    expect(tabs.slice(0, 4).map(value => value.trim())).toEqual(['Spec', 'Options', 'Tests', 'Result']);
    await panel.getByRole('tab', { name: 'Tests', exact: true }).click();
    await expect(panel.getByRole('tabpanel', { name: 'Tests' })).toBeVisible();
    return panel;
};

async function reply(response: Awaited<ReturnType<APIRequestContext['get']>>) {
    expect(response.ok(), await response.text()).toBe(true);
    return response.status() === 204 ? null : response.json();
}

test.afterEach(resetViewState);

test('a draft script test checks JSON and exit code while preserving the board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    page.setDefaultTimeout(10000);
    const { board } = await reply(await request.post(`${runner()}/boards`, { data: { name: `Script examples ${crypto.randomUUID()}` } }));
    const path = `${runner()}/boards/${board.slug}`;
    const id = crypto.randomUUID(), successor = crypto.randomUUID();
    try {
        const workflow = await reply(await request.post(`${path}/workflows`, { data: { name: 'Examples', values: { label: 'live' } } }));
        await reply(await request.post(`${path}/flow-nodes`, { data: { flowNodes: [
            { id, title: 'Prepare result', type: 'system-script', status: 'draft', workflow: workflow.id,
                script: 'echo sample >&2\nprintf \'{"value":"%s","label":"%s"}\\n\' "$INPUT" "$LABEL"\nexit 7\n',
                environment: { INPUT: '{{input.value}}', LABEL: '{{context.label}}' },
                spot: { x: 40, y: 60 }, onSuccess: { flowNodes: [successor] }, routes: [{ condition: '7', flowNode: successor }] },
            { id: successor, title: 'Successor', type: 'system-script', script: 'exit 99\n', spot: { x: 350, y: 60 } },
        ] } }));
        const panel = await openTests(page, request, board.slug, id);
        await expect(panel.getByText('No tests yet.')).toBeVisible();
        await panel.getByRole('button', { name: 'Add test' }).click();
        const editor = page.getByRole('dialog', { name: 'Add test' });
        await editor.getByLabel('Test name').fill('Sample');
        await editor.getByLabel('JSON input', { exact: true }).fill('{"value":"sample"}');
        await editor.getByLabel('Context variables (JSON)').fill('{"label":"fixture"}');
        await editor.getByLabel('Expected JSON output').fill('{"label":"fixture","value":"sample"}');
        await editor.getByLabel('Expected JSON Schema').fill('{"type":"object","required":["label","value"]}');
        await editor.getByLabel('CEL conditions').fill('output.value == input.value && exitCode == 7');
        await editor.getByLabel('Expected exit code').fill('7');
        await editor.getByRole('button', { name: 'Add test' }).click();
        await expect(editor).toBeHidden();
        const row = panel.getByRole('region', { name: 'Sample', exact: true });
        await expect(row.getByText('Runs on Worker host')).toBeVisible();
        const before = await reply(await request.get(path));
        const card = before.flowNodes.find((node: { id: string }) => node.id === id);
        const testPath = `${path}/flow-nodes/${id}/tests/${card.tests[0].id}`;
        await row.getByRole('button', { name: 'Run test Sample' }).click();
        await expect(row.getByText('Passed', { exact: true })).toBeVisible();
        await expect(row.getByText('Observed exit code 7')).toBeVisible();
        const { attempt, stale } = await reply(await request.get(testPath));
        expect(stale).toBe(false);
        expect(attempt).toMatchObject({ state: 'passed', output: { value: 'sample', label: 'fixture' }, stderr: 'sample\n', exitCode: 7 });
        expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
        const after = await reply(await request.get(path));
        expect(after.flowNodes).toEqual(before.flowNodes);
        expect(after.workflows).toEqual(before.workflows);
        expect(after.flowNodes.find((node: { id: string }) => node.id === id).status).toBe('draft');

        const copy = await reply(await request.get(`${path}/workflows/${workflow.id}/clipboard`));
        expect(copy.flowNodes[0].tests).toEqual(card.tests);
        const pasted = await reply(await request.post(`${path}/workflows/clipboard`, { data: { clipboard: copy } }));
        expect(pasted.flowNodes[0].tests).toEqual(card.tests);
        expect(await reply(await request.get(`${path}/flow-nodes/${pasted.flowNodes[0].id}/tests/${card.tests[0].id}`)))
            .toMatchObject({ attempt: null });

        await row.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Edit test' }).click();
        const edit = page.getByRole('dialog', { name: 'Edit test' });
        await edit.getByLabel('Expected exit code').fill('0');
        await edit.getByRole('button', { name: 'Apply' }).click();
        await expect(edit).toBeHidden();
        await expect(row.getByText('Out of date')).toBeVisible();
        await row.getByRole('button', { name: 'Run test Sample' }).click();
        await expect(row.getByText('Expected exit code 0, got 7.')).toBeVisible();
        await row.getByRole('combobox', { name: 'Manual verdict' }).click();
        await page.getByRole('option', { name: 'Failed', exact: true }).click();
        await row.getByRole('textbox', { name: 'Verdict note' }).fill('Exit code confirmed');
        await row.getByRole('button', { name: 'Record verdict' }).click();
        await expect(row.getByText('Manual verdict · Failed · Exit code confirmed')).toBeVisible();

        await reply(await request.patch(`${path}/flow-nodes/${id}`, { data: { script: 'echo started >&2\nsleep 10', timeoutSeconds: 1 } }));
        await expect(row.getByText('Out of date')).toBeVisible();
        const beforeTimeout = await reply(await request.get(path));
        await row.getByRole('button', { name: 'Run test Sample' }).click();
        await expect(row.getByText('the test exceeded its 1s timeout')).toBeVisible();
        expect((await reply(await request.get(testPath))).attempt).toMatchObject({ state: 'error', stderr: 'started\n' });
        const afterTimeout = await reply(await request.get(path));
        expect(afterTimeout.flowNodes).toEqual(beforeTimeout.flowNodes);
        expect(afterTimeout.workflows).toEqual(beforeTimeout.workflows);

        await row.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Delete test' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Delete test' }).click();
        await expect(panel.getByText('No tests yet.')).toBeVisible();
        await expect.poll(async () => (await request.get(testPath)).status()).toBe(404);
    } finally {
        await request.delete(path);
    }
});

test('AI test turns start fresh and keep expectations and replies out of the workflow', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    test.setTimeout(120000);
    page.setDefaultTimeout(10000);
    const api = (path: string) => runner() + path;
    const fakePi = resolve(__dirname, '../../../operation/worker/internal/hybridflow-runner/harnesses/pi/testdata/fake-pi.mjs');
    await reply(await request.put(api('/profile-secrets/card-test'), { data: { value: 'fixture-key' } }));
    await reply(await request.put(api('/profiles'), { data: {
        version: 1,
        installations: [{ id: 'fixture', engine: 'pi', version: '1.7.0', path: fakePi, protocol: 'pi-rpc-1.7', external: true }],
        profiles: [{ id: 'card-test', name: 'Card test', revision: 0, installationId: 'fixture', defaultModel: 'fixture/test-model',
            defaultEffort: 'off', mcpServers: [], connections: [{ provider: 'fixture', api: 'openai-completions',
                baseUrl: 'http://127.0.0.1:1/v1', secretRef: 'private:card-test',
                models: [
                    { id: 'test-model', input: ['text'], contextWindow: 10000, maxTokens: 1024 },
                    { id: 'other-model', input: ['text'], contextWindow: 10000, maxTokens: 1024 },
                ] }] }],
    } }));
    const agent = await publishTestAgent(request, { name: `Example agent ${crypto.randomUUID()}`, harness: 'pi' });
    const judge = await publishTestAgent(request, { name: `Test evaluator ${crypto.randomUUID()}`, harness: 'pi' });
    const { board } = await reply(await request.post(api('/boards'), { data: { name: `AI examples ${crypto.randomUUID()}` } }));
    const path = api(`/boards/${board.slug}`), id = crypto.randomUUID(), next = crypto.randomUUID();
    const chatIds: string[] = [];
    try {
        const workflow = await reply(await request.post(`${path}/workflows`, { data: { name: 'Live', values: { nameOfExample: 'live value' } } }));
        await reply(await request.post(`${path}/flow-nodes`, { data: { flowNodes: [
            { id, title: 'Prompt to test', type: 'ai', status: 'draft', workflow: workflow.id,
                body: 'Example {{input.value}} in {{context.nameOfExample}}.\n\n```currentWorkflow.marker\n"temporary"\n```',
                settings: { agent: agent.id, harness: 'pi', profileId: 'card-test', effort: 'off', permission: 'bypassPermissions', folder: '/' },
                onSuccess: { flowNode: next, mode: 'continue', compact: true }, spot: { x: 40, y: 60 },
                tests: [{ id: 'example', name: 'Draft example', input: { value: 'fixture input' },
                    variables: { nameOfExample: 'fixture context' }, expect: { status: 'done', cel: ['status == "done" && "private criterion" != ""'] } }] },
            { id: next, title: 'Next task', type: 'human', spot: { x: 360, y: 60 } },
        ] } }));
        const chat = await reply(await request.post(api('/conversations'), { data: {
            agentId: agent.id, harness: 'pi', profileId: 'card-test', folder: '', effort: 'off', permissionMode: 'bypassPermissions',
            task: { board: board.slug, flowNodeId: id }, title: 'Workflow conversation',
        } }));
        chatIds.push(chat.id);
        const existingChat = await reply(await request.get(api(`/conversations/${chat.id}`)));
        const panel = await openTests(page, request, board.slug, id);
        const row = panel.getByRole('region', { name: 'Draft example', exact: true });
        const before = await reply(await request.get(path));
        const testPath = `${path}/flow-nodes/${id}/tests/example`;
        await row.getByRole('button', { name: 'Run test Draft example' }).click();
        await expect(row.getByText('Observed AI status done')).toBeVisible({ timeout: 30000 });
        const first = (await reply(await request.get(testPath))).attempt;
        chatIds.push(first.conversationId);
        expect(first).toMatchObject({ state: 'passed', costUSD: 0.001, configuration: {
            agentCommit: agent.published.commit, harness: 'pi', profileId: 'card-test', model: 'fixture/test-model',
        } });
        expect(first.reply).toContain('fixture input in fixture context');
        const firstChat = await reply(await request.get(api(`/conversations/${first.conversationId}`)));
        expect(JSON.stringify(firstChat.messages)).not.toContain('private criterion');
        expect(firstChat.task).toBeUndefined();
        const after = await reply(await request.get(path));
        expect(after.flowNodes).toEqual(before.flowNodes);
        expect(after.workflows).toEqual(before.workflows);

        const def = first.definition;
        await reply(await request.patch(`${path}/flow-nodes/${id}`, { data: {
            tests: [{ ...def, expect: { status: 'blocked', output: 'private expected output' } }],
        } }));
        await expect(row.getByText('Out of date')).toBeVisible();
        await row.getByRole('button', { name: 'Run test Draft example' }).click();
        await expect(row.getByText('Expected AI status "blocked", got "done".')).toBeVisible();
        const second = (await reply(await request.get(testPath))).attempt;
        chatIds.push(second.conversationId);
        expect(second.conversationId).not.toBe(first.conversationId);
        const secondChat = await reply(await request.get(api(`/conversations/${second.conversationId}`)));
        expect(secondChat.sessionId).not.toBe(firstChat.sessionId);
        expect(JSON.stringify(secondChat.messages)).not.toContain('private expected output');
        expect(await reply(await request.get(api(`/conversations/${chat.id}`)))).toEqual(existingChat);
        expect((await reply(await request.get(path))).workflows).toEqual(before.workflows);

        const agentPath = `${workerApi()}/agentic-resources-api/agents/${agent.id}`;
        await reply(await request.patch(agentPath, { data: { instructions: 'Answer the given example.' } }));
        const current = await reply(await request.post(agentPath + '/publish', { data: { bump: 'patch' } }));
        const criteria = 'The fixture label and context must appear in the answer.';
        const testDef = { ...def, expect: { status: 'done', criteria, output: 'hidden expected answer' } };
        const nodePath = `${path}/flow-nodes/${id}`;
        await reply(await request.patch(nodePath, { data: { tests: [testDef] } }));
        const liveBeforeCampaign = await reply(await request.get(path));
        const campaignPath = nodePath + '/test-campaigns';
        const run = async (evaluator: object, variants: object[] = []) => {
            const started = await reply(await request.post(campaignPath, { data: {
                testIds: ['example'], repetitions: 2, variants, evaluator,
            } }));
            await expect.poll(async () => (await reply(await request.get(campaignPath + '/' + started.id))).state, { timeout: 45000 }).toBe('complete');
            return reply(await request.get(campaignPath + '/' + started.id));
        };
        const campaign = await run({ agentId: judge.id, harness: 'pi', profileId: 'card-test' },
            [{ model: 'fixture/other-model' }, { agentCommit: agent.published.commit }]);
        expect(campaign.attempts).toHaveLength(6);
        const attempts = [];
        for (const summary of campaign.attempts) {
            const trial = await reply(await request.get(nodePath + '/test-attempts/' + summary.id));
            attempts.push(trial);
            chatIds.push(trial.conversationId, trial.evaluation.conversationId);
            expect(trial).toMatchObject({
                state: 'failed', costUSD: 0.001,
                evaluation: { state: 'passed', reason: 'The supplied evidence matches the criterion.',
                    costUSD: 0.001, configuration: { agentId: judge.id, agentCommit: judge.published.commit } },
            });
            const trialChat = await reply(await request.get(api(`/conversations/${trial.conversationId}`)));
            expect(trialChat.task).toBeUndefined();
            expect(JSON.stringify(trialChat.messages)).not.toContain(criteria);
            expect(JSON.stringify(trialChat.messages)).not.toContain('hidden expected answer');
            const judgeChat = await reply(await request.get(api(`/conversations/${trial.evaluation.conversationId}`)));
            expect(judgeChat.task).toBeUndefined();
            expect(JSON.stringify(judgeChat.messages)).toContain(criteria);
            expect(JSON.stringify(judgeChat.messages)).toContain('hidden expected answer');
        }
        expect(new Set(attempts.flatMap(trial => [trial.conversationId, trial.evaluation.conversationId])).size).toBe(12);
        expect(attempts.filter(trial => trial.variantId === 'card').every(trial => trial.configuration.agentCommit === current.published.commit)).toBe(true);
        expect(attempts.filter(trial => trial.variantId === '1').map(trial => trial.configuration.model)).toEqual(['fixture/other-model', 'fixture/other-model']);
        expect(attempts.filter(trial => trial.variantId === '2').map(trial => trial.configuration.agentCommit))
            .toEqual([agent.published.commit, agent.published.commit]);
        const manual = await reply(await request.patch(testPath + '/verdict', { data: {
            attemptId: attempts[0].id, verdict: 'failed', note: 'Manual observation',
        } }));
        expect(manual).toMatchObject({ review: { verdict: 'failed' }, evaluation: { state: 'passed' } });

        const unavailable = await run({ agentId: crypto.randomUUID(), harness: 'pi' });
        for (const summary of unavailable.attempts) {
            const trial = await reply(await request.get(nodePath + '/test-attempts/' + summary.id));
            chatIds.push(trial.conversationId);
            expect(trial).toMatchObject({ state: 'failed', evaluation: { state: 'unavailable' } });
        }
        const selection = { baseline: { campaignId: campaign.id, variantId: 'card' },
            candidate: { campaignId: unavailable.id, variantId: 'card' } };
        const compare = async (verdict: string) => reply(await request.post(nodePath + '/test-comparison', { data: { ...selection, verdict } }));
        expect((await compare('automatic')).tests[0]).toMatchObject({
            regression: false, baseline: { passRate: 0, distinctOutputs: 1 }, candidate: { passRate: 0, unreviewed: 0 }, costDeltaUSD: 0,
        });
        const evaluatorComparison = (await compare('evaluator')).tests[0];
        expect(evaluatorComparison).toMatchObject({ regression: false, baseline: { passRate: 1 }, candidate: { unreviewed: 2 } });
        expect(evaluatorComparison.candidate.passRate).toBeUndefined();
        const liveAfterCampaign = await reply(await request.get(path));
        expect(liveAfterCampaign.flowNodes).toEqual(liveBeforeCampaign.flowNodes);
        expect(liveAfterCampaign.workflows).toEqual(liveBeforeCampaign.workflows);
        expect(await reply(await request.get(api(`/conversations/${chat.id}`)))).toEqual(existingChat);
    } finally {
        for (const chat of chatIds) await request.delete(api(`/conversations/${chat}`));
        await request.delete(path);
        await removeTestAgent(request, agent.id);
        await removeTestAgent(request, judge.id);
    }
});

test('script campaigns show retained evidence, regressions and execution errors in Tests', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    page.setDefaultTimeout(10000);
    const { board } = await reply(await request.post(`${runner()}/boards`, { data: { name: `Script campaigns ${crypto.randomUUID()}` } }));
    const path = `${runner()}/boards/${board.slug}`, id = crypto.randomUUID(), next = crypto.randomUUID();
    const cardPath = `${path}/flow-nodes/${id}`;
    const history = cardPath + '/test-campaigns';
    const launch = async (panel: Awaited<ReturnType<typeof openTests>>) => {
        await panel.getByRole('button', { name: 'Run campaign' }).click();
        const dialog = page.getByRole('dialog', { name: 'Run test campaign' });
        await expect(dialog.getByText('4 attempts including the card configuration')).toBeVisible();
        await dialog.getByRole('button', { name: 'Run campaign' }).click();
        await expect(dialog).toBeHidden();
        const entry = (await reply(await request.get(history))).campaigns[0];
        await expect.poll(async () => (await reply(await request.get(history + '/' + entry.id))).state).toBe('complete');
        return entry;
    };
    try {
        const workflow = await reply(await request.post(path + '/workflows', { data: { name: 'Run isolation', values: { live: 42 } } }));
        const baselineScript = "printf '{\"ok\":true}\\n'";
        await reply(await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id, title: 'Script to compare', type: 'system-script', status: 'draft', workflow: workflow.id,
                script: baselineScript, environment: { MODE: '{{input.mode}}' }, timeoutSeconds: 1,
                routes: [{ condition: '0', flowNode: next }], onSuccess: { flowNodes: [next] },
                tests: [
                    { id: 'json', name: 'Response shape', input: { mode: 'normal' }, expect: { output: { ok: true } } },
                    { id: 'time', name: 'Deadline', input: { mode: 'wait' }, expect: { exitCode: 0 } },
                ], spot: { x: 40, y: 60 } },
            { id: next, title: 'Successor', type: 'human', spot: { x: 330, y: 60 } },
        ] } }));
        await page.setViewportSize({ width: 960, height: 800 });
        const panel = await openTests(page, request, board.slug, id);
        const baseline = await launch(panel);
        const changed = 'if [ "$MODE" = wait ]; then sleep 5; else printf \'{"ok":false}\\n\'; fi';
        await reply(await request.patch(cardPath, { data: { script: changed } }));
        const before = await reply(await request.get(path));
        const candidate = await launch(panel);
        const results = await reply(await request.post(cardPath + '/test-comparison', { data: {
            baseline: { campaignId: baseline.id, variantId: 'card' },
            candidate: { campaignId: candidate.id, variantId: 'card' },
        } }));
        expect(results.tests).toMatchObject([
            { id: 'json', regression: true, baseline: { passRate: 1 }, candidate: { passRate: 0, failed: 2, errors: 0 } },
            { id: 'time', regression: true, baseline: { passRate: 1 }, candidate: { errors: 2, failed: 0 } },
        ]);
        const retained = await reply(await request.get(history + '/' + baseline.id));
        expect(retained.attempts).toHaveLength(4);
        expect(new Set(retained.attempts.map((attempt: { id: string }) => attempt.id)).size).toBe(4);
        const evidence = await reply(await request.get(cardPath + '/test-attempts/' + retained.attempts[0].id));
        expect(evidence).toMatchObject({ source: baselineScript, output: { ok: true }, definition: { name: 'Response shape' },
            configuration: { scriptType: 'system', environment: ['MODE=normal'] } });

        await panel.getByRole('button', { name: 'Compare' }).click();
        const comparison = page.getByRole('dialog', { name: 'Compare test results' });
        await expect(comparison.getByRole('row').filter({ hasText: 'Response shape' }).getByText('Regression')).toBeVisible();
        await expect(comparison.getByRole('row').filter({ hasText: 'Deadline' }).getByText(/2 execution errors/)).toBeVisible();
        const after = await reply(await request.get(path));
        expect(after.flowNodes).toEqual(before.flowNodes);
        expect(after.workflows).toEqual(before.workflows);
    } finally {
        await request.delete(path);
    }
});
