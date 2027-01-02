import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test.use({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });

test('configures a recurring Scheduler and stops it after reconnecting', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 1360, height: 820 });
    const api = workerApi() + '/hybridflow-runner';
    const created = await request.post(api + '/boards', { data: { name: 'Reminder ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = api + '/boards/' + board.slug;
    const clock = crypto.randomUUID();
    const task = crypto.randomUUID();
    const card = page.locator('[data-flow-node-id="' + clock + '"]');
    const editor = page.getByTestId('flow-node-panel');
    const auditTab = editor.getByRole('tab', { name: 'Audit log', exact: true });
    const specTab = editor.getByRole('tab', { name: 'Spec', exact: true });
    const audit = editor.getByRole('tabpanel', { name: 'Audit log' });
    const group = page.getByRole('group', { name: 'Schedule', exact: true });
    const time = group.getByLabel('Time', { exact: true });
    const choose = async (name: string, label: string) => {
        await group.getByRole('combobox', { name, exact: true }).click();
        await page.locator('.ant-select-item-option-content:visible')
            .filter({ hasText: new RegExp('^' + label + '$') }).click();
    };
    try {
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: clock, title: 'Reminder', type: 'scheduler', spot: { x: 50, y: 60 }, onSuccess: { flowNode: task } },
            { id: task, title: 'Review', type: 'human', status: 'done', spot: { x: 320, y: 60 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        await card.click();
        await auditTab.click();
        await expect(audit.getByText('No status changes recorded.')).toBeVisible();
        await specTab.click();
        await expect(card.getByTestId('play-flow-node')).toHaveCount(0);
        await choose('Schedule mode', 'Monthly');
        await choose('Day of month', 'Day 7');
        await time.fill('07:30');
        await time.press('Tab');
        await expect(card).toContainText('Monthly · Day 7 · 07:30');
        await choose('Schedule mode', 'Daily');
        await expect(card).toContainText('Daily · 07:30');
        await choose('Schedule mode', 'Weekly');
        await choose('Day of week', 'Friday');
        await expect(card).toContainText('Every Fri · 07:30');
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes
            .find((node: { id: string }) => node.id === clock)?.at).toBe('weekly Fri 07:30');
        await page.reload();
        await card.click();
        await expect(time).toHaveValue('07:30');
        await expect(group.locator('.kiao-form-row')).toHaveCSS('gap', '7px');
        await expect(time).toHaveCSS('height', '23px');
        expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await expect(group).toContainText('Friday');
        await expect(group.locator('[title]:not([title=""])')).toHaveCount(0);
        await time.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: 'runner’s local time' })).toContainText('*');
        await card.getByTestId('play-flow-node').click();
        await page.getByRole('dialog', { name: 'Start a chain run' }).getByRole('button', { name: 'Start', exact: true }).click();
        await expect(card.getByTestId('flow-node-card-scheduled')).toBeVisible();
        await page.reload();
        await card.click();
        await expect(time).toBeDisabled();
        await auditTab.click();
        const log = audit.locator('pre');
        await expect(log).toHaveText(/ready → running$/);
        const stored = await request.get(`${workerApi()}/hybridflow-store-api/flow-nodes/${clock}/audit-log`);
        expect(stored.ok(), await stored.text()).toBe(true);
        const { auditLog } = await stored.json();
        const [timestamp] = (auditLog as string).split(' ', 1);
        const localTime = new Date(timestamp).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' });
        await expect(log).toContainText(localTime);
        expect(await log.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        await card.getByTestId('flow-node-card-scheduled').hover();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Next trigger' })).toBeVisible();
        await card.getByTestId('flow-node-card-scheduled').click();
        await expect(log).toHaveText(/^[^\n]+ running → ready\n[^\n]+ ready → running$/);
        await specTab.click();
        await expect(time).toBeEnabled();
        await expect(card.getByTestId('play-flow-node')).toBeVisible();
        await expect(page.locator('[data-flow-node-id="' + task + '"]')).toHaveAttribute('data-status', 'done');
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});

test('plays a one-time Scheduler again after Stop', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: 'Wait ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = api + '/' + board.slug;
    const id = crypto.randomUUID();
    const card = page.locator(`[data-flow-node-id="${id}"]`);
    const play = card.getByTestId('play-flow-node');
    const stop = card.getByTestId('flow-node-card-scheduled');
    try {
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id, title: 'Wait', type: 'scheduler', duration: '30m', spot: { x: 100, y: 100 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        for (let attempt = 0; attempt < 2; attempt++) {
            await expect(card).toHaveAttribute('data-status', 'ready');
            await play.click();
            await page.getByRole('dialog', { name: 'Start a chain run' }).getByRole('button', { name: 'Start', exact: true }).click();
            await expect(stop).toBeVisible();
            await expect(card).toHaveAttribute('data-status', 'running');
            await stop.click();
            await expect(card).toHaveAttribute('data-status', 'ready');
        }
        const stored = await request.get(`${workerApi()}/hybridflow-store-api/flow-nodes/${id}/audit-log`);
        expect(stored.ok(), await stored.text()).toBe(true);
        const { auditLog } = await stored.json();
        expect((auditLog as string).split('\n').map(line => line.slice(line.indexOf(' ') + 1)))
            .toEqual(['running → ready', 'ready → running', 'running → ready', 'ready → running']);
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
