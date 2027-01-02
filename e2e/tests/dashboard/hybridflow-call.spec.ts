import { test, expect, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('a Call task starts a chain on another board with its description', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = workerApi() + '/hybridflow-runner';
    const createBoard = async (name: string) => {
        const response = await request.post(api + '/boards', { data: { name: name + ' ' + crypto.randomUUID() } });
        await expect(response).toBeOK();
        return (await response.json()).board.slug;
    };
    const source = await createBoard('Caller');
    const target = await createBoard('Receiver');
    const path = (slug: string) => api + '/boards/' + slug;
    const read = async (slug: string, id: string) => (await request.get(path(slug) + '/flow-nodes/' + id)).json();
    const entry = crypto.randomUUID();
    const delay = crypto.randomUUID();
    const title = 'Receive ' + entry.slice(0, 8);
    const group = page.getByRole('group', { name: 'Call settings' });
    const wait = group.getByRole('checkbox', { name: 'Wait for the called chain' });
    const description = 'Review {{literal}}';
    try {
        const added = await request.post(path(target) + '/flow-nodes', { data: { flowNodes: [
            { id: entry, type: 'start', title, onSuccess: { flowNode: delay } },
            { id: delay, type: 'scheduler', title: 'Receive input', duration: '1s' },
        ] } });
        await expect(added).toBeOK();
        await page.goto('hybridflow/boards/' + source);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 235, y: 90 } });
        await page.getByRole('menuitem', { name: 'New Call task', exact: true }).click();
        const card = page.getByTestId('flow-node-card');
        await expect(group).toContainText('No value');
        await expect(wait).not.toBeChecked();
        await expect(card.getByTestId('play-flow-node')).toHaveCount(0);
        const id = (await card.getAttribute('data-flow-node-id'))!;
        const event = group.getByRole('combobox', { name: 'Start event' });
        await event.fill(title);
        await page.locator('.ant-select-item-option-content:visible').filter({ hasText: title }).click();
        await group.getByRole('combobox', { name: 'Value to pass' }).click();
        await page.locator('.ant-select-item-option-content:visible').getByText('Task description').click();
        await wait.check();
        await page.getByTestId('panel-source').fill(description);
        await expect.poll(() => read(source, id)).toMatchObject({
            body: description, call: { startId: entry, value: 'description', wait: true },
        });

        await page.goto('about:blank');
        await expect(await request.put(workerApi() + '/config/dashboard-view-state-small.json', {
            data: { version: 1, global: { theme: 'dark' }, folders: {}, files: {} },
        })).toBeOK();
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.goto('hybridflow/boards/' + source + '/flow-nodes/' + id);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(group).toContainText(title);
        await expect(group).toContainText('Task description');
        await expect(wait).toBeChecked();
        await expect(group.locator('.kiao-form-row')).toHaveCSS('gap', '7px');
        await expect(group.locator('[title]:not([title=""])')).toHaveCount(0);
        expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await event.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: title })).toContainText('*');
        const play = async () => {
            await card.getByTestId('play-flow-node').click();
            const dialog = page.getByRole('dialog', { name: 'Start a chain run' });
            await dialog.getByRole('button', { name: 'Start', exact: true }).click();
        };
        await play();
        await expect.poll(() => read(target, delay)).toMatchObject({ status: 'done', output: description });
        await expect.poll(() => read(source, id)).toMatchObject({ status: 'done' });

        // A second play without a value must clear the event's earlier output.
        const previous = (await read(target, delay)).completion;
        page.setDefaultTimeout(10000);
        await page.goto('hybridflow/boards/' + source + '/flow-nodes/' + id);
        await expect(group).toContainText(title);
        await group.getByRole('combobox', { name: 'Value to pass' }).click();
        await page.locator('.ant-select-item-option-content:visible').getByText('No value').click();
        await wait.uncheck();
        await expect.poll(async () => (await read(source, id)).call).toEqual({ startId: entry, value: 'none' });
        await play();
        await expect.poll(async () => (await read(target, delay)).completion).toBeGreaterThan(previous);
        expect(await read(target, delay)).not.toHaveProperty('output');
        expect(await read(target, entry)).not.toHaveProperty('output');
    } finally {
        await request.delete(path(source));
        await request.delete(path(target));
    }
});
