import { test, expect, resetViewState, workerApi } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

test('offers Play once an AI task’s workflow reference resolves', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(path, { data });
        await expect(response).toBeOK();
        return response.json();
    };
    const { board } = await post(boards, { name: `Task reference ${crypto.randomUUID().slice(0, 8)}` });
    const path = `${boards}/${board.slug}`;
    let agentId: string | undefined;
    try {
        const agent = await publishTestAgent(request, { name: 'Context reviewer', harness: 'claude' });
        agentId = agent.id;
        const workflow = await post(`${path}/workflows`, { name: 'Release' });
        const { flowNodes: [task] } = await post(`${path}/flow-nodes`, { flowNodes: [{
            title: 'Review', type: 'ai', status: 'ready', workflow: workflow.id, spot: { x: 80, y: 80 },
            body: 'Review {{context.phase.note}}.',
            settings: { agent: agentId, effort: 'medium', permission: 'manual', folder: '/' },
        }] });
        await page.goto(`hybridflow/boards/${board.slug}`);
        const card = page.locator(`[data-flow-node-id="${task.id}"]`);
        const play = card.getByTestId('play-flow-node');
        const mark = card.getByRole('img', { name: 'Incomplete' });
        await expect(card).toHaveAttribute('data-status', 'ready');
        await expect(play).toHaveCount(0);
        await mark.focus();
        await expect(page.getByRole('tooltip')).toContainText('Description cannot resolve {{context.phase.note}}.');

        await page.getByTestId('content-workflow').click({ position: { x: 20, y: 12 } });
        const values = page.getByRole('textbox', { name: 'Workflow values (JSON)' });
        await values.fill('{"phase":{"note":"Draft"}}');
        await expect(mark).toHaveCount(0);
        await play.click();
        await expect(page.getByRole('dialog', { name: 'Start a chain run' })).toBeVisible();
    } finally {
        await request.delete(path);
        if (agentId) await removeTestAgent(request, agentId);
    }
});

test('edits shared workflow values as JSON and uses them in a Human task', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const send = async (method: 'POST' | 'PATCH', path: string, data: Record<string, unknown>) => {
        const response = await request.fetch(path, { method, data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const { board } = await send('POST', boards, { name: `Workflow values ${crypto.randomUUID().slice(0, 8)}` });
    const path = `${boards}/${board.slug}`;
    try {
        const workflow = await send('POST', `${path}/workflows`, { name: 'Release' });
        const workflowPath = `${path}/workflows/${workflow.id}`;
        const title = 'Review {{workflow.phase.note}}';
        await send('POST', `${path}/flow-nodes`, { flowNodes: [{
            title, type: 'human', status: 'todo', workflow: workflow.id, spot: { x: 80, y: 80 },
            body: '{{workflow.name}}: {{workflow.phase.note}} / {{workflow.external}}.',
        }] });

        await page.goto(`hybridflow/boards/${board.slug}`);
        const card = page.getByTestId('flow-node-card');
        await expect(card.getByText(title, { exact: true })).toBeVisible();
        const openWorkflow = () => page.getByTestId('content-workflow').click({ position: { x: 20, y: 12 } });
        await openWorkflow();
        const panel = page.getByTestId('workflow-panel');
        const editor = panel.getByRole('textbox', { name: 'Workflow values (JSON)' });
        const workflowName = 'UAT de {{workflow.phase.note}}';
        const nameInput = panel.getByRole('textbox', { name: 'Workflow name' });
        const label = page.getByTestId('content-workflow-label');
        await nameInput.fill(workflowName);
        await expect(label).toHaveText(workflowName);
        await expect(editor).toHaveText('{}');

        await send('PATCH', workflowPath, { setValues: { phase: { note: 'Draft' }, retired: true } });
        await expect(editor).toContainText('"Draft"');
        await expect(card.getByText('Review Draft', { exact: true })).toBeVisible();
        await expect(label).toHaveText('UAT de Draft');

        await editor.fill('{"phase":');
        await expect(panel.getByRole('alert')).toHaveText('Invalid JSON');
        await send('PATCH', workflowPath, { setValues: { external: 'Retained' } });
        await expect(editor).toHaveText('{"phase":');
        await editor.fill('[]');
        await expect(panel.getByRole('alert')).toHaveText('Values must be a JSON object.');
        await editor.fill('{"name":"Other"}');
        await expect(panel.getByRole('alert')).toHaveText('Group ID and name are read-only in JSON.');

        const phase = { note: 'Approved', steps: [false, null] };
        await editor.fill(JSON.stringify({ phase, decision: null }));
        await expect.poll(async () => (await (await request.get(workflowPath)).json()).values)
            .toEqual({ phase, decision: null, external: 'Retained' });
        await expect(editor).toContainText('"Retained"');

        await page.reload();
        await openWorkflow();
        await expect(editor).toContainText('"Approved"');
        await expect(nameInput).toHaveValue(workflowName);
        await expect(label).toHaveText('UAT de Approved');
        await expect(card.getByText('Review Approved', { exact: true })).toBeVisible();
        await card.click();
        await expect(page.getByTestId('flow-node-title')).toHaveValue(title);
        await page.getByRole('button', { name: 'Work on this task', exact: true }).click();
        await expect(page.getByTestId('work-on-task')).toContainText(`${workflowName}: Approved / Retained.`);
    } finally {
        await request.delete(path);
    }
});

test('selects and clears a schema independently for board and workflow values', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(path, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const suffix = crypto.randomUUID().slice(0, 8);
    const { board: catalog } = await post(boards, { name: `Schemas ${suffix}` });
    try {
        const schemaId = crypto.randomUUID();
        const schemaTitle = `${catalog.name} / Approval`;
        await post(`${boards}/${catalog.slug}/flow-nodes`, { flowNodes: [{
            id: schemaId, title: 'Approval', type: 'value', valueType: 'json-schema',
            value: { type: 'object', properties: { approved: { type: 'boolean' } } },
            uiSchema: { approved: { 'ui:title': 'Ready to release' } },
        }] });
        const values = { approved: 'pending' };
        const { board } = await post(boards, { name: `Typed values ${suffix}`, values });
        const path = `${boards}/${board.slug}`;
        try {
            const workflow = await post(`${path}/workflows`, { name: 'Release', values });
            const workflowPath = `${path}/workflows/${workflow.id}`;
            await post(`${path}/flow-nodes`, { flowNodes: [{
                title: 'Review', type: 'human', workflow: workflow.id, spot: { x: 100, y: 110 },
            }] });

            const openBoard = async () => {
                await page.getByRole('button', { name: 'Board settings', exact: true }).click();
            };
            const openWorkflow = async () => {
                await page.getByTestId('content-workflow').click({ position: { x: 20, y: 12 } });
            };
            const groupValues = (panel: string) => page.getByTestId(panel).getByRole('region', { name: 'Values', exact: true });
            const boardValues = groupValues('board-settings-panel');
            const workflowValues = groupValues('workflow-panel');
            const select = async (region: typeof boardValues, option: string) => {
                await region.getByRole('combobox', { name: 'Values type' }).click();
                await page.locator('.ant-select-dropdown:visible').getByText(option, { exact: true }).click();
            };
            const savedBoard = async () => (await (await request.get(path)).json()).board;
            const savedWorkflow = async () => (await (await request.get(workflowPath)).json());

            await page.goto(`hybridflow/boards/${board.slug}`);
            await openBoard();
            await expect(boardValues.getByText('Free JSON', { exact: true })).toBeVisible();
            await select(boardValues, schemaTitle);
            await expect.poll(savedBoard).toMatchObject({ valuesType: schemaId, values });
            await expect(boardValues.getByRole('combobox', { name: 'Ready to release', exact: true })).toBeVisible();
            await boardValues.getByRole('button', { name: 'JSON', exact: true }).click();
            await expect(boardValues.locator('.cm-lintRange-error')).toBeVisible();

            await openWorkflow();
            await expect(workflowValues.getByText('Free JSON', { exact: true })).toBeVisible();
            await select(workflowValues, schemaTitle);
            await expect.poll(savedWorkflow).toMatchObject({ valuesType: schemaId, values });
            await workflowValues.getByRole('button', { name: 'JSON', exact: true }).click();
            await expect(workflowValues.locator('.cm-lintRange-error')).toBeVisible();

            await page.reload();
            await openBoard();
            await expect(boardValues.getByText(schemaTitle, { exact: true })).toBeVisible();
            await openWorkflow();
            await expect(workflowValues.getByText(schemaTitle, { exact: true })).toBeVisible();
            const approved = workflowValues.getByRole('combobox', { name: 'Ready to release', exact: true });
            await approved.click();
            await page.locator('.ant-select-dropdown:visible').getByText('No', { exact: true }).click();
            await expect.poll(savedWorkflow).toMatchObject({ values: { approved: false } });
            await select(workflowValues, 'Free JSON');
            await expect.poll(async () => (await savedWorkflow()).valuesType).toBeUndefined();
            await expect(workflowValues.locator('.cm-lintRange-error')).toHaveCount(0);
            expect(await savedWorkflow()).toMatchObject({ values: { approved: false } });
            expect(await savedBoard()).toMatchObject({ valuesType: schemaId, values });
            const clear = await request.patch(`${boards}/${catalog.slug}/flow-nodes/${schemaId}`, { data: { uiSchema: null } });
            expect(clear.ok(), await clear.text()).toBe(true);
            await page.reload();
            await openBoard();
            await expect(boardValues.getByRole('combobox', { name: 'Approved', exact: true })).toBeVisible();
            expect(await savedBoard()).toMatchObject({ valuesType: schemaId, values });
        } finally {
            await request.delete(path);
        }
    } finally {
        await request.delete(`${boards}/${catalog.slug}`);
    }
});
