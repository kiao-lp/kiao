import { test, expect, resetViewState, flushViewState, workerApi, type APIRequestContext, type Page } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';
import type { HarnessChainRun } from '../../../reference/kiao-worker/src/harness-types';

test('a chat message retries the failed AI task and completes the original chain', async ({ page, request }) => {
    await sendAfterFailure(page, request, 'resume');
});

test('declining a retry sends only the chat message and keeps the failure', async ({ page, request }) => {
    await sendAfterFailure(page, request, 'decline');
});

async function sendAfterFailure(page: Page, request: APIRequestContext, choice: 'resume' | 'decline') {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL || process.env.E2E_VIBE !== '1',
        'requires a throwaway hybridflow-store and the controlled Vibe ACP fixture');
    await resetViewState();
    const api = workerApi() + '/hybridflow-runner';
    const login = api + '/auth/vibe/login';
    await expect(await request.post(login + '/start')).toBeOK();
    await expect.poll(async () => (await request.get(login + '/status')).json()).toMatchObject({ ok: true, pending: false });
    const agent = await publishTestAgent(request, { name: 'Retry reviewer', harness: 'vibe' });
    const created = await request.post(api + '/boards', { data: { name: 'Retry ' + crypto.randomUUID() } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const url = api + '/boards/' + board.id;
    const task = crypto.randomUUID(), end = crypto.randomUUID();
    let chat: string | undefined;
    try {
        const settings = { agent: agent.id, harness: 'vibe', model: 'mistral-large-4-0', effort: 'high', permission: 'manual', folder: '/' };
        await expect(await request.post(url + '/flow-nodes', { data: { flowNodes: [
            { id: task, type: 'ai', title: 'Review', body: 'report task failure', settings, status: 'ready',
                spot: { x: 100, y: 100 }, onSuccess: { flowNode: end } },
            { id: end, type: 'end', title: 'Finish', status: 'ready', spot: { x: 500, y: 100 } },
        ] } })).toBeOK();
        const play = await request.post(api + '/chain-runs/play', { data: { path: board.slug, flowNodeId: task, name: 'Review' } });
        await expect(play).toBeOK();
        const { run } = await play.json();
        const current = async () => (await (await request.get(api + '/chain-runs')).json()).runs
            .find((entry: HarnessChainRun) => entry.id === run.id);
        await expect.poll(current).toMatchObject({ state: 'ended', flowNodeId: task, canResumeWithPrompt: true });
        chat = (await current()).chat;

        await page.goto('hybridflow/boards/' + board.slug);
        await page.getByTestId('flow-node-card-chat').click();
        const composer = page.getByRole('textbox', { name: 'Message for the agent' });
        const send = page.getByRole('button', { name: 'Send', exact: true });
        await expect(send).toBeDisabled();
        const prompt = choice === 'resume' ? 'Finish the review.' : 'Explain what failed.';
        await composer.fill(prompt);
        await send.click();
        const dialog = page.getByRole('dialog', { name: 'Carry on with the board?' });
        const messages = async () => (await (await request.get(api + '/conversations/' + chat)).json()).messages;
        if (choice === 'decline') {
            await dialog.getByRole('button', { name: 'No, this message only' }).click();
            await expect.poll(async () => (await messages()).slice(-2)).toMatchObject([
                { role: 'user', text: prompt }, { role: 'assistant', text: 'Vibe resumed' },
            ]);
            expect((await messages()).at(-2).runId).toBeFalsy();
            await expect.poll(async () => (await current()).canResumeWithPrompt).toBeFalsy();
            expect(await current()).toMatchObject({ state: 'ended', flowNodeId: task, flowNodes: [
                { id: task, status: 'error' }, { id: end, status: 'ready' },
            ] });
            return;
        }
        await dialog.getByRole('button', { name: 'Yes, carry on' }).click();
        await expect.poll(current).toMatchObject({ state: 'ended', flowNodeId: end, flowNodes: [
            { id: task, status: 'done', played: true }, { id: end, status: 'done', played: true },
        ] });
        await expect(composer).toHaveValue('');
        expect((await messages()).slice(-2)).toMatchObject([
            { role: 'user', text: prompt, runId: run.id, flowNodeId: task },
            { role: 'assistant', text: 'Vibe resumed' },
        ]);
    } finally {
        await flushViewState(page);
        if (chat) await request.delete(api + '/conversations/' + chat);
        await request.delete(url);
        await removeTestAgent(request, agent.id);
        await request.delete(workerApi() + '/credentials/VIBE_TOKEN');
        await resetViewState();
    }
}
