import { test, expect, resetViewState, flushViewState, workerApi } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';

test.skip(!process.env.E2E_HYBRIDFLOW_URL || process.env.E2E_VIBE !== '1',
    'requires a throwaway hybridflow-store and the controlled Vibe ACP fixture');

test('interactive board sends saved changes to the same primary conversation across activations', async ({ page, request }) => {
    await resetViewState();
    const api = workerApi() + '/hybridflow-runner';
    const login = api + '/auth/vibe/login';
    await expect(await request.post(login + '/start')).toBeOK();
    await expect.poll(async () => (await request.get(login + '/status')).json()).toMatchObject({ ok: true, pending: false });
    const agent = await publishTestAgent(request, { name: 'Interactive reviewer', harness: 'vibe' });
    const created = await request.post(api + '/boards', { data: { name: 'Interactive ' + crypto.randomUUID() } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const url = api + '/boards/' + board.id;
    const read = async () => (await request.get(url)).json();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const start = button('Start interactive mode');
    const stop = button('Stop interactive mode');
    const dialog = page.getByRole('dialog', { name: 'Start interactive mode' });
    const instructions = dialog.getByRole('textbox', { name: "Instructions pour l'agent" });
    const submit = dialog.getByRole('button', { name: 'Start', exact: true });
    const canvas = page.getByTestId('content-canvas');
    let chat: string | undefined;
    const transcript = async () => (await request.get(api + '/conversations/' + chat)).json();
    const prompts = async (): Promise<string[]> => (await transcript()).messages
        .filter((entry: { role: string }) => entry.role === 'user').map((entry: { text: string }) => entry.text);
    try {
        const aiDefaults = {
            agent: agent.id, harness: 'vibe', model: 'mistral-large-4-0', effort: 'high', permission: 'manual',
        };
        await expect(await request.patch(url, { data: { aiDefaults } })).toBeOK();
        await page.goto('hybridflow/boards/' + board.slug);
        await start.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Start interactive mode' })).toBeVisible();
        await expect(start).not.toHaveAttribute('title');
        await start.click();
        await expect(submit).toBeDisabled();
        await expect(instructions).toHaveAttribute('required');
        await expect(instructions).not.toHaveAttribute('title');
        await instructions.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: "Instructions pour l'agent *" })).toBeVisible();
        await instructions.fill('   ');
        await expect(submit).toBeDisabled();
        await instructions.fill('Review each new task.');
        await expect(dialog.getByRole('button', { name: 'Agent', exact: true })).toContainText(agent.name);
        await page.setViewportSize({ width: 440, height: 720 });
        await expect(submit).toBeInViewport({ ratio: 1 });
        await expect(instructions).toHaveValue('Review each new task.');
        expect(await instructions.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(14);
        expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        await page.setViewportSize({ width: 1500, height: 850 });
        await submit.click();
        await expect(stop).toBeVisible();
        chat = (await read()).board.chat;
        expect(chat).toBeTruthy();
        await expect.poll(transcript).toMatchObject({
            model: aiDefaults.model, permissionMode: 'manual', effort: 'high', agentVersion: { agentId: agent.id },
            running: false, messages: [{ role: 'user' }, { role: 'assistant', text: 'Vibe ready' }],
        });
        const [first] = await prompts();
        expect(first).toContain('Review each new task.');
        expect(first).toContain('kiao-hybridflow MCP tools');
        expect(first).toContain(`handle "${board.id}"`);
        expect(first).toContain('you will automatically receive updates');
        expect(first).toContain('Do not re-read the board to verify its contents before writing.');
        expect(first).not.toContain('Check the current board before writing.');
        expect(JSON.parse(first.split('\n\n').at(-1)!)).toMatchObject({
            type: 'snapshot', board: { id: board.id, chat }, flowNodes: [], workflows: [],
        });

        await canvas.click({ button: 'right', position: { x: 90, y: 115 } });
        await page.getByRole('menuitem', { name: 'New Human node' }).click();
        const title = page.getByRole('textbox', { name: 'Flow node title' });
        await title.fill('Check figures');
        await expect.poll(async () => (await read()).flowNodes[0]?.title).toBe('Check figures');
        await canvas.click({ position: { x: 125, y: 410 } });
        await expect.poll(async () => (await prompts()).length).toBe(2);
        const node = (await read()).flowNodes[0];
        expect(JSON.parse((await prompts())[1])).toMatchObject({
            type: 'events', boardId: board.id,
            events: [{ type: 'node.created', node: { id: node.id, title: node.title, spot: node.spot } }],
        });
        await expect.poll(async () => (await transcript()).running).toBe(false);
        await stop.click();
        await start.click();
        await expect(dialog).toContainText('Primary conversation');
        await instructions.fill('Now check links.');
        await submit.click();
        await expect(stop).toBeVisible();
        await expect.poll(async () => (await prompts()).length).toBe(3);
        expect((await read()).board.chat).toBe(chat);
        const next = (await prompts())[2];
        expect(next).toContain('Now check links.');
        expect(JSON.parse(next.split('\n\n').at(-1)!)).toMatchObject({
            type: 'snapshot', flowNodes: [{ id: node.id, title: 'Check figures' }],
        });
        await canvas.getByTestId('flow-node-card').click();
        await title.fill('Check tables');
        await expect.poll(async () => (await read()).flowNodes[0].title).toBe('Check tables');
        await canvas.click({ position: { x: 125, y: 410 } });
        await expect.poll(async () => (await prompts()).length).toBe(4);
        expect(JSON.parse((await prompts())[3]).events).toEqual([{
            type: 'node.updated', nodeId: node.id, changes: { title: { before: 'Check figures', after: 'Check tables' } },
        }]);
        await stop.click();
        await expect(start).toBeVisible();

        // Larger boards still reach the agent without exceeding the shared socket's frame limit.
        const description = 'x'.repeat(1 << 20);
        await expect(await request.patch(url, { data: { description } })).toBeOK();
        await start.click();
        await instructions.fill('Check the full board.');
        await submit.click();
        await expect(stop).toBeVisible();
        await expect.poll(async () => (await prompts()).length).toBe(5);
        const last = (await transcript()).messages.filter((entry: { role: string }) => entry.role === 'user').at(-1);
        expect(last.text).toContain('Check the full board.');
        expect(last.text).toContain('Do not re-read the board to verify its contents before writing.');
        expect(last.attachments).toMatchObject([{ name: 'hybridflow-board.json' }]);
        const attached = await request.get(api + '/attachments/' + last.attachments[0].id);
        await expect(attached).toBeOK();
        const json = await attached.json();
        expect(json.type).toBe('snapshot');
        expect(json.board.id).toBe(board.id);
        expect(json.board.description.length).toBe(description.length);
        await stop.click();
    } finally {
        await flushViewState(page);
        if (chat) await request.delete(api + '/conversations/' + chat);
        await request.delete(url);
        await removeTestAgent(request, agent.id);
        await request.delete(workerApi() + '/credentials/VIBE_TOKEN');
        await resetViewState();
    }
});
