import { test, expect, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('Kiao Ready shows and saves its activation without starting a chain on edit', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = `${workerApi()}/hybridflow-runner`;
    const { runners } = await (await request.get(`${api}/runners`)).json();
    const [runner] = runners;
    const created = await request.post(`${api}/boards`, { data: { name: `Boot ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const boardUrl = `${api}/boards/${board.slug}`;
    try {
        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 235, y: 90 } });
        await page.getByRole('menuitem', { name: 'New Kiao Ready', exact: true }).click();
        const card = page.getByTestId('flow-node-card');
        const symbol = card.getByTestId('flow-node-card-kind');
        const checkbox = page.getByRole('checkbox', { name: 'Enable Kiao Ready' });
        await expect(checkbox).not.toBeChecked();
        const box = checkbox.locator('..');
        await expect(box).toHaveCSS('border-radius', '4px');
        const select = page.getByTestId('flow-node-runner');
        await expect(select).toContainText('All runners');
        await expect(page.getByRole('combobox', { name: 'Runner' })).toBeVisible();
        await expect(symbol).toHaveAccessibleName('Kiao Ready, disabled');
        await expect(symbol).toHaveCSS('border-top-style', 'dashed');
        await expect(symbol).toHaveAttribute('data-type', 'kiao-ready');
        const id = await card.getAttribute('data-flow-node-id');
        const read = async () => (await request.get(`${boardUrl}/flow-nodes/${id}`)).json();
        await select.click();
        await page.locator('.ant-select-dropdown:visible').getByText(runner.name, { exact: true }).click();
        await expect.poll(read).toMatchObject({ settings: { runner: runner.id } });
        await checkbox.check();
        await expect(symbol).toHaveAccessibleName('Kiao Ready, enabled');
        await expect(symbol).toHaveCSS('border-top-style', 'solid');
        await expect.poll(read).toMatchObject({ enabled: true, status: 'ready' });

        await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${id}`);
        await expect(checkbox).toBeChecked();
        await expect(select).toContainText(runner.name);
        await select.hover();
        await select.locator('.ant-select-clear').click();
        await expect.poll(async () => (await read()).settings?.runner ?? '').toBe('');
        await expect(checkbox).toBeChecked();
        await expect(select).toContainText('All runners');
        await checkbox.uncheck();
        await expect.poll(async () => (await read()).enabled ?? false).toBe(false);
        await page.goto('about:blank');
        await expect(await request.put(`${workerApi()}/config/dashboard-view-state.json`, {
            data: { version: 1, global: { theme: 'dark' }, folders: {}, files: {} },
        })).toBeOK();
        await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${id}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(box).toHaveCSS('border-radius', '4px');
        await expect(select).toContainText('All runners');
        await expect(symbol).toHaveAccessibleName('Kiao Ready, disabled');
        await expect(checkbox).not.toBeChecked();
    } finally {
        await request.delete(boardUrl);
    }
});
