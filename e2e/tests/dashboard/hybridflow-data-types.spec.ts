import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('edits flow node types, synchronizes passive nodes and flags only mismatched paths', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 1440, height: 850 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: 'Types ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = api + '/' + board.slug;
    const [start, wait, fork, script, end, first, second] = Array.from({ length: 7 }, () => crypto.randomUUID());
    const select = async (id: string, title: string) => {
        await page.locator('[data-flow-node-id="' + id + '"]').click();
        await expect(page.getByTestId('flow-node-title')).toHaveValue(title);
    };
    const field = (side: string) => page.getByTestId('flow-node-' + side + '-type');
    const arrow = (target: string) => page.locator('[data-testid="content-link"][data-to="' + target + '"]');
    const choose = async (id: string, side: string, name: string, patch: object) => {
        const label = name ? board.name + ' / ' + name : 'No ' + side + ' type';
        const combo = field(side).getByRole('combobox');
        await combo.fill(label);
        const choice = page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: label });
        await expect(choice).toBeVisible();
        const [saved] = await Promise.all([
            page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/flow-nodes/' + id)),
            choice.click(),
        ]);
        expect(saved.ok(), await saved.text()).toBe(true);
        expect(saved.request().postDataJSON()).toEqual(patch);
    };
    const normal = 'var(--accent)';
    const error = 'var(--flow-node-error)';
    try {
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: start, type: 'start', title: 'Begin', spot: { x: 10, y: 25 }, onSuccess: { flowNode: wait } },
            { id: wait, type: 'scheduler', title: 'Wait', spot: { x: 260, y: 25 }, onSuccess: { flowNode: fork } },
            { id: fork, type: 'gateway', title: 'Split', spot: { x: 490, y: 25 }, onSuccess: { flowNodes: [script, end] } },
            { id: script, type: 'system-script', title: 'Run', spot: { x: 500, y: 270 }, inputType: first },
            { id: end, type: 'end', title: 'Finish', spot: { x: 240, y: 270 }, inputType: second },
            { id: first, title: 'Request', type: 'value', valueType: 'json-schema', value: {}, spot: { x: 10, y: 460 } },
            { id: second, title: 'Answer', type: 'value', valueType: 'json-schema', value: {}, spot: { x: 390, y: 460 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        await select(start, 'Begin');
        await expect(field('input')).toHaveCount(0);
        await choose(start, 'output', 'Request', { outputType: first });
        await expect(arrow(wait)).toHaveAttribute('stroke', normal);
        await select(wait, 'Wait');
        await choose(wait, 'input', 'Answer', { inputType: second, outputType: second });
        await expect(field('output')).toContainText('Answer');
        await expect(arrow(wait)).toHaveAttribute('stroke', error);
        await expect(arrow(wait)).toHaveAttribute('marker-end', 'url(#board-arrow-head-error)');
        await page.getByRole('img', { name: /Begin.*Wait.*types differ/ }).focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Type mismatch' })).toBeVisible();
        await choose(wait, 'output', 'Request', { inputType: first, outputType: first });
        await expect(field('input')).toContainText('Request');
        await expect(arrow(wait)).toHaveAttribute('stroke', normal);
        await select(fork, 'Split');
        await choose(fork, 'output', 'Request', { inputType: first, outputType: first });
        await expect(arrow(script)).toHaveAttribute('stroke', normal);
        await expect(arrow(end)).toHaveAttribute('stroke', error);
        await select(script, 'Run');
        await expect(field('output')).toContainText('No output type');
        await choose(script, 'output', 'Answer', { outputType: second });
        await expect(field('input')).toContainText('Request');
        await page.reload();
        await expect(arrow(end)).toHaveAttribute('stroke', error);
        await select(script, 'Run');
        await expect(field('output')).toContainText('Answer');
        await expect(field('input')).toContainText('Request');
        await select(end, 'Finish');
        await expect(field('output')).toHaveCount(0);
        await choose(end, 'input', '', { inputType: '' });
        await expect(arrow(end)).toHaveAttribute('stroke', normal);
        await select(wait, 'Wait');
        await choose(wait, 'input', '', { inputType: '', outputType: '' });
        await expect(field('output')).toContainText('No output type');
        await expect(arrow(wait)).toHaveAttribute('stroke', normal);
        await expect(arrow(fork)).toHaveAttribute('stroke', normal);
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
