import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

const FOOTER_PATH = 'kiao-user-config/task-description-footer.md';
const board = {
    id: 'footer-board', slug: 'footer-board', name: 'Footer board', archived: false, revision: 1,
    createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
};

test.afterEach(async ({ request }) => {
    await request.delete(`${workerApi()}/delete?path=${FOOTER_PATH}`);
    await resetViewState();
});

test('saves the global Markdown footer and starts new Hybridflow tasks with it', async ({ page, request }) => {
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(hybridflow|agentic)/, '');
        if (path === '/changes') return route.abort();
        if (path === '/boards') return route.fulfill({ json: { boards: [board] } });
        if (path === `/boards/${board.slug}`) {
            return route.fulfill({ json: { board, flowNodes: [], workflows: [], cursor: 0 } });
        }
        if (path === `/boards/${board.id}/flow-nodes` && route.request().method() === 'POST') {
            return route.fulfill({ status: 201, json: route.request().postDataJSON() });
        }
        await route.fulfill({ json: { agents: [], runners: [] } });
    });

    await page.goto(`hybridflow/boards/${board.slug}`);
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Configuration…', exact: true }).click();

    const panel = page.getByRole('dialog', { name: 'Configuration', exact: true });
    const footer = panel.getByRole('textbox', { name: 'Task description footer', exact: true });
    const save = panel.getByRole('button', { name: 'Save', exact: true });
    const markdown = '## Vérifications\n\n- [ ] Relire le résultat\n- [ ] Lancer les tests';
    await expect(footer).toHaveValue('');
    await expect(save).toBeDisabled();
    await footer.fill(markdown);
    await save.click();
    await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
    await expect(save).toBeDisabled();
    const persisted = await request.get(fileUrl(FOOTER_PATH));
    expect(persisted.ok()).toBeTruthy();
    expect(await persisted.text()).toBe(markdown);

    await page.reload();
    await expect(footer).toHaveValue(markdown);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();

    const canvas = page.getByTestId('content-canvas');
    for (const [type, y] of [['ai', 20], ['human', 220]] as const) {
        const created = page.waitForRequest(request => request.method() === 'POST'
            && new URL(request.url()).pathname === `/api/hybridflow/boards/${board.id}/flow-nodes`);
        await canvas.click({ button: 'right', position: { x: 20, y } });
        await page.getByTestId('new-flow-node').and(page.locator(`[data-type="${type}"]`)).click();
        expect((await created).postDataJSON().flowNodes).toEqual([expect.objectContaining({ type, body: `\n\n${markdown}` })]);
        await expect(page.getByRole('textbox', { name: 'Task description', exact: true })).toHaveValue(`\n\n${markdown}`);
    }
});
