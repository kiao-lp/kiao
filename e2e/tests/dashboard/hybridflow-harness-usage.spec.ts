import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('sets a Harness usage condition from the selected account and restores it from the board', async ({ page, request }, testInfo) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(api, { data: { name: `Usage ${crypto.randomUUID().slice(0, 8)}` } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = `${api}/${board.slug}`;
    try {
        const targets = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [
            { title: 'Publish', type: 'human', spot: { x: 320, y: 40 } },
        ] } });
        const { flowNodes: [publish] } = await targets.json();
        const view = await request.put(`${workerApi()}/config/dashboard-view-state.json`, { data: {
            version: 1, folders: {}, files: {},
            global: { toolBars: {
                off: ['left'], width: {}, secondCentralArea: false,
                placement: { 'hybridflow-ui-flow-node': 'right' }, selected: { right: 'hybridflow-ui-flow-node' },
            } },
        } });
        expect(view.ok()).toBe(true);
        await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
            harnesses: [
                { value: 'codex', label: 'Codex', supportsUsage: true },
                { value: 'claude', label: 'Claude', supportsUsage: true },
                { value: 'pi', label: 'Pi', supportsUsage: false },
            ],
        } }));
        const reads: string[] = [];
        await page.route('**/hybridflow-runner/usage?harness=*', route => {
            const harness = new URL(route.request().url()).searchParams.get('harness');
            reads.push(harness ?? '');
            if (reads.length === 1) {
                return route.fulfill({ status: 503 });
            }
            const minutes = harness === 'codex' ? [300, 10080, 0, 300] : [90];
            return route.fulfill({ json: { windows: minutes.map(windowMinutes => ({ windowMinutes, percentUsed: 20 })) } });
        });
        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 60, y: 65 } });
        const menuItem = page.getByRole('menuitem', { name: 'New Harness usage' });
        await expect(menuItem).toBeVisible();
        expect(await menuItem.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
        await menuItem.click();
        const card = page.getByTestId('flow-node-card').filter({ has: page.getByRole('img', { name: 'Harness usage' }) });
        const panel = page.getByTestId('flow-node-panel');
        const group = panel.getByRole('group', { name: 'Harness usage' });
        const choose = async (name: string, label: string) => {
            await panel.getByRole('combobox', { name, exact: true }).click();
            await page.locator('.ant-select-item-option-content:visible').filter({ hasText: new RegExp('^' + label + '$') }).click();
        };
        const limit = group.getByRole('combobox', { name: 'Usage limit' });
        const percent = group.getByRole('spinbutton', { name: 'Percentage used' });
        await expect(card).toHaveAttribute('data-shape', 'circle');
        await expect(card.getByTestId('play-flow-node')).toHaveCount(0);
        await expect(limit).toBeDisabled();
        await expect(group.locator('[aria-required=true], input[required]')).toHaveCount(4);
        await group.getByRole('combobox', { name: 'Harness', exact: true }).click();
        await expect(page.locator('.ant-select-item-option-content:visible')).toHaveText(['Codex', 'Claude']);
        await page.locator('.ant-select-item-option-content:visible').filter({ hasText: 'Codex' }).click();
        await limit.click();
        await expect(group.getByText('Could not refresh usage limits.', { exact: false })).toBeVisible();
        await page.keyboard.press('Escape');
        await group.getByRole('button', { name: 'Retry' }).click();
        await expect(group.getByRole('button', { name: 'Retry' })).toHaveCount(0);
        await limit.click();
        await expect(page.locator('.ant-select-item-option-content:visible')).toHaveText(['5 hours', '7 days']);
        await page.locator('.ant-select-item-option-content:visible').filter({ hasText: '7 days' }).click();
        await choose('Comparison', '>=');
        await percent.fill('101');
        await expect(percent).toHaveAttribute('aria-invalid', 'true');
        await expect(group.getByRole('alert')).toHaveText('Enter a whole number from 0 to 100.');
        await percent.fill('85');
        await percent.press('Enter');
        await expect(card.getByText('codex · 7d ≥ 85%')).toBeVisible();
        await choose('Harness', 'Claude');
        await expect(card.getByTestId('play-flow-node')).toHaveCount(0);
        await choose('Usage limit', '90 minutes');
        await choose('Comparison', '<=');
        await percent.fill('0');
        await percent.press('Enter');
        await choose('On success', 'Publish');
        await expect.poll(async () => {
            const { flowNodes } = await (await request.get(path)).json();
            return flowNodes.find((node: { type: string }) => node.type === 'harness-usage');
        }).toMatchObject({
            harnessUsage: { harness: 'claude', windowMinutes: 90, operator: '<=', percent: 0 },
            onSuccess: { flowNode: publish.id },
        });
        expect([...new Set(reads)]).toEqual(['codex', 'claude']);
        const count = reads.length;
        await page.reload();
        await card.click();
        await expect(group.getByText('90 minutes', { exact: true })).toBeVisible();
        await expect(percent).toHaveValue('0');
        await expect(card.getByTestId('play-flow-node')).toBeVisible();
        await expect(card.getByText('claude · 90 min ≤ 0%')).toBeVisible();
        await expect(group.locator('[title]:not([title=""])')).toHaveCount(0);
        await percent.hover();
        await expect(page.getByRole('tooltip', { name: /Percentage used/ })).toHaveText('Percentage used *');
        await percent.focus();
        await page.mouse.move(500, 500);
        const gauge = card.getByRole('img', { name: 'Harness usage' });
        await gauge.focus();
        await expect(gauge).toBeFocused();
        await expect(page.getByRole('tooltip').filter({ hasText: 'every 10 minutes' })).toBeVisible();
        expect(reads).toHaveLength(count);
        expect(await group.evaluate(el => getComputedStyle(el).gap)).toBe('7px');
        await gauge.blur();
        await page.screenshot({ path: testInfo.outputPath('usage-light.png'), animations: 'disabled' });
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /^Theme\b/ }).hover();
        await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await panel.evaluate(el => { el.style.width = '190px'; });
        await expect.poll(() => group.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('usage-narrow.png'), animations: 'disabled' });
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
