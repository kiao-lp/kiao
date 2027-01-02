import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('edits repeatability and returns a successful repeatable script to Ready', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    const boards = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(boards, { data: { name: 'Repeat ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = boards + '/' + board.slug;
    const scriptId = crypto.randomUUID();
    const triggerId = crypto.randomUUID();
    const valueId = crypto.randomUUID();
    const card = (id: string) => page.locator(`[data-flow-node-id="${id}"]`);
    const editor = page.getByTestId('flow-node-panel');
    const status = editor.getByRole('button', { name: 'Status', exact: true });
    const repeatable = editor.getByRole('checkbox', { name: 'Repeatable', exact: true });
    const savedScript = async () => (await (await request.get(path)).json()).flowNodes
        .find((node: { id: string }) => node.id === scriptId);
    const playScript = async () => {
        await card(scriptId).getByTestId('play-flow-node').click();
        await page.getByRole('dialog', { name: 'Start a chain run' })
            .getByRole('button', { name: 'Start', exact: true }).click();
    };
    try {
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: scriptId, title: 'Print', type: 'system-script', script: 'printf "hello\\n"', spot: { x: 160, y: 60 } },
            { id: triggerId, title: 'Start', type: 'start', spot: { x: 50, y: 60 } },
            { id: valueId, title: 'Value', type: 'value', spot: { x: 360, y: 60 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        await card(triggerId).click();
        await expect(repeatable).toBeChecked();
        await expect(repeatable).toBeDisabled();
        await status.click();
        await expect(page.getByRole('menuitem')).toHaveText(['Ready', 'In progress', 'Error']);
        await page.keyboard.press('Escape');

        await card(scriptId).click();
        await expect(repeatable).toBeEnabled();
        await expect(repeatable).not.toBeChecked();
        await status.click();
        await expect(page.getByRole('menuitem')).toHaveText(['Draft', 'Ready', 'In progress', 'Interrupted', 'Done', 'Error']);
        await page.keyboard.press('Escape');

        await playScript();
        await expect(card(scriptId)).toHaveAttribute('data-status', 'done');
        const first = await savedScript();
        await card(scriptId).click();
        await repeatable.check();
        await expect.poll(async () => (await savedScript()).repeatable).toBe(true);
        await playScript();
        await expect.poll(async () => (await savedScript()).completion).toBeGreaterThan(first.completion);
        await expect(card(scriptId)).toHaveAttribute('data-status', 'ready');
        const valueBorder = await card(valueId).evaluate(element => getComputedStyle(element).borderTopColor);
        await expect(card(scriptId)).toHaveCSS('border-top-color', valueBorder);
        await page.reload();
        await card(scriptId).click();
        await expect(repeatable).toBeChecked();
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
