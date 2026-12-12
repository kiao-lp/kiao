import { test, expect, workerApi, resetViewState, flushViewState } from '../harness';

test('changes a board status from its settings tab strip and shows it in both lists', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    const api = workerApi() + '/hybridflow-runner';
    const response = await request.post(api + '/boards', { data: { name: `Board status ${crypto.randomUUID()}` } });
    expect(response.ok(), await response.text()).toBe(true);
    const { board } = await response.json();
    const path = '/boards/' + board.slug;
    try {
        const created = await request.post(api + path + '/flow-nodes', {
            data: { flowNodes: [{ title: 'Review', type: 'human', spot: { x: 30, y: 40 } }] },
        });
        expect(created.ok(), await created.text()).toBe(true);
        const { flowNodes: [node] } = await created.json();

        await page.goto('boards/' + board.slug);
        await page.getByRole('button', { name: 'Board settings' }).click();
        const settings = page.getByTestId('tool-bar-right');
        await expect(settings.getByTestId('board-settings-panel')).toBeVisible();
        const status = settings.locator('.ant-tabs-nav').getByRole('button', { name: 'Board status' });
        await expect(status).toHaveAttribute('data-status', 'ready');

        await page.getByTestId('bar-toggle-left').click();
        await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
        const sideRow = page.getByTestId('boards-panel').getByTestId('board-row-' + board.slug);
        const readyIcon = sideRow.getByTitle('Ready', { exact: true });
        await expect(readyIcon).toBeVisible();
        const readyColor = await readyIcon.evaluate(icon => getComputedStyle(icon).color);

        await status.click();
        const blocked = page.getByRole('menuitem', { name: 'Blocked', exact: true });
        const blockedColor = await blocked.locator('[data-status="blocked"]').first().evaluate(icon => getComputedStyle(icon).color);
        expect(blockedColor).not.toBe(readyColor);
        await blocked.click();
        await expect(status).toHaveAttribute('data-status', 'blocked');
        await expect(sideRow.getByTitle('Blocked', { exact: true })).toHaveCSS('color', blockedColor);

        const card = page.getByTestId('flow-node-card');
        await expect(card).toHaveAttribute('data-status', 'ready');
        const updated = await request.patch(api + path + '/flow-nodes/' + node.id, { data: { status: 'done' } });
        expect(updated.ok(), await updated.text()).toBe(true);
        const saved = await request.get(api + path);
        expect(saved.ok(), await saved.text()).toBe(true);
        expect(await saved.json()).toMatchObject({ board: { status: 'blocked' }, flowNodes: [{ id: node.id, status: 'done' }] });

        await page.getByRole('button', { name: 'Back to boards' }).click();
        await expect(page).toHaveURL(/\/boards$/);
        await page.reload();
        const pageRow = page.getByTestId('boards-page').getByTestId('board-row-' + board.slug);
        await expect(pageRow.getByTitle('Blocked', { exact: true })).toHaveCSS('color', blockedColor);
        await expect(pageRow.getByRole('link')).toHaveAccessibleDescription('Board status: Blocked');
    } finally {
        await request.delete(api + path);
        if (page.url().includes('/dashboard/')) await flushViewState(page);
        await resetViewState();
    }
});
