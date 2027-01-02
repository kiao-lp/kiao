import { test, expect, workerApi } from '../harness';

test('finds a board and workflow by description and pastes a complete independent board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const api = workerApi() + '/hybridflow-runner';
    const post = async (path: string, data: unknown) => {
        const response = await request.post(api + path, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const key = crypto.randomUUID().slice(0, 8);
    const values = { settings: [false, 0, null, '', { members: [] }] };
    const { board } = await post('/boards', { name: 'Release ' + key, values, boardFolder: '/releases', files: ['/brief.md'] });
    const path = '/boards/' + board.slug;
    let copyPath: string | undefined;
    try {
        const group = await post(path + '/workflows', { name: 'Review', values: { shared: null }, workflowFolder: '{{boardFolder}}/qa' });
        await post(path + '/workflows', { name: 'Empty', values: { active: false } });
        const start = crypto.randomUUID(), review = crypto.randomUUID(), schema = crypto.randomUUID();
        await post(path + '/flow-nodes', { flowNodes: [
            { id: start, title: 'Start', type: 'start', onSuccess: { flowNode: review } },
            { id: review, title: 'Review', type: 'human', workflow: group.id, status: 'done', outputType: schema, body: 'Check release', spot: { x: 90, y: 140 } },
            { id: schema, title: 'Schema', type: 'value', valueType: 'json-schema', value: { type: 'object' } },
            { title: 'Archived value', type: 'value', workflow: group.id, valueType: schema, value: values, archived: true },
        ] });
        const output = await request.patch(api + path + '/flow-nodes/' + review, { data: { output: { reviewed: false } } });
        expect(output.ok(), await output.text()).toBe(true);

        await page.goto('hybridflow/boards/' + board.slug);
        await page.getByRole('button', { name: 'Board settings' }).click();
        const boardDescription = 'Deployment checklist ' + key;
        const workflowDescription = 'Approval meeting ' + key;
        const editDescription = async (panelId: string, description: string) => {
            const field = page.getByTestId(panelId).getByRole('textbox', { name: 'Short description' });
            await field.fill(description);
            await field.press('Enter');
        };
        await editDescription('board-settings-panel', boardDescription);
        await page.getByTestId('content-workflow').filter({ hasText: 'Review' }).click({ position: { x: 18, y: 12 } });
        await editDescription('workflow-panel', workflowDescription);
        for (const [kind, description, id] of [['board', boardDescription, board.id], ['workflow', workflowDescription, group.id]]) {
            await expect.poll(async () => {
                const response = await request.get(api + '/search', { params: { kind, q: description.toUpperCase() } });
                return (await response.json()).hits;
            }).toEqual([expect.objectContaining({ kind, id, board: board.slug, description })]);
        }

        await page.goto('hybridflow/boards');
        const list = page.getByTestId('boards-page');
        await list.getByTestId('board-row-' + board.slug).getByRole('link').click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Copy board as JSON' }).click();
        await expect(page.getByText(`Board “${board.name}” copied as JSON.`)).toBeVisible();
        const text = await page.evaluate(() => navigator.clipboard.readText());
        expect(JSON.parse(text)).toMatchObject({ kind: 'kiao-board', version: 2, name: board.name, description: boardDescription, values });
        const pasted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/boards/clipboard'));
        await list.click({ button: 'right', position: { x: 8, y: 8 } });
        await page.getByRole('menuitem', { name: 'Paste board' }).click();
        const response = await pasted;
        expect(response.ok(), await response.text()).toBe(true);
        const { board: copy } = await response.json();
        copyPath = '/boards/' + copy.slug;
        await expect(page).toHaveURL(new RegExp(copyPath + '$'));
        const active = await (await request.get(api + copyPath)).json();
        expect(active.flowNodes.some((node: { archived?: boolean }) => node.archived)).toBe(false);
        const saved = await (await request.get(api + copyPath + '?archived=1')).json();
        expect(saved.board).toMatchObject({ name: board.name + ' (copy)', description: boardDescription, values, boardFolder: '/releases', files: ['/brief.md'] });
        expect(saved.board.id).not.toBe(board.id);
        const copiedGroup = saved.workflows.find((g: { name: string }) => g.name === 'Review');
        expect(copiedGroup).toMatchObject({ description: workflowDescription, values: { shared: null }, workflowFolder: '{{boardFolder}}/qa' });
        expect(copiedGroup.id).not.toBe(group.id);
        expect(saved.workflows).toContainEqual(expect.objectContaining({ name: 'Empty', values: { active: false } }));
        const node = (title: string) => saved.flowNodes.find((n: { title: string }) => n.title === title);
        expect(node('Schema').id).not.toBe(schema);
        expect(node('Review').id).not.toBe(review);
        expect(node('Start').onSuccess.flowNode).toBe(node('Review').id);
        expect(node('Review')).toMatchObject({ workflow: copiedGroup.id, status: 'done', outputType: node('Schema').id, output: { reviewed: false }, spot: { x: 90, y: 140 } });
        expect(node('Archived value')).toMatchObject({ workflow: copiedGroup.id, valueType: node('Schema').id, value: values, archived: true });
    } finally {
        if (copyPath) await request.delete(api + copyPath);
        await request.delete(api + path);
    }
});
