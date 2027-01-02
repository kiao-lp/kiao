import { test, expect, resetViewState } from '../harness';

test.afterEach(resetViewState);

test('task tabs retain edits and keep the archive action available', async ({ page }) => {
    const stamp = { createdAt: '2026-11-11T08:00:00Z', updatedAt: '2026-11-11T08:00:00Z', revision: 1 };
    const task = {
        id: 'writer', title: 'Write a greeting', type: 'ai', status: 'ready',
        body: 'Write a greeting.', output: { message: 'Hello' },
        spot: { x: 80, y: 80 }, ...stamp,
    };
    const board = {
        board: { id: 'task-output', slug: 'task-output', name: 'Task output', archived: false, ...stamp },
        flowNodes: [task, {
            id: 'reviewer', title: 'Review the greeting', type: 'human', status: 'done',
            body: 'Review it.', output: 'Approved', spot: { x: 450, y: 80 }, ...stamp,
        }],
        workflows: [], cursor: 0,
    };
    let usageReads = 0;
    let costUsdMicros = 1_230_000;
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        if (path === '/boards/task-output/flow-nodes/writer/usage') {
            usageReads += 1;
            await route.fulfill({ json: {
                reports: 2, inputTokens: 12400, outputTokens: 3100,
                cacheReadTokens: 8000, cacheWriteTokens: 1200, reasoningTokens: 500,
                costUsdMicros,
            } });
        } else if (path === '/boards/task-output/flow-nodes/writer' && route.request().method() === 'PATCH') {
            Object.assign(task, route.request().postDataJSON(), { revision: task.revision + 1 });
            await route.fulfill({ json: task });
        } else if (path === '/boards/task-output') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/changes') {
            await route.abort();
        } else {
            await route.fulfill({ json: { agents: [], runners: [], schemaValues: [] } });
        }
    });

    await page.goto('hybridflow/boards/task-output');
    await page.locator('[data-flow-node-id="writer"]').click();
    const panel = page.getByTestId('flow-node-panel');
    const specTab = panel.getByRole('tab', { name: 'Spec', exact: true });
    const optionsTab = panel.getByRole('tab', { name: 'Options', exact: true });
    const resultTab = panel.getByRole('tab', { name: 'Result', exact: true });
    const archive = panel.getByRole('button', { name: 'Archive node' });
    await expect(panel.getByRole('button', { name: 'Delete node' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Instantiate template', exact: true })).toHaveCount(0);
    await expect(specTab).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByTestId('flow-node-result')).toHaveCount(0);
    const specBox = (await specTab.boundingBox())!;
    const optionsBox = (await optionsTab.boundingBox())!;
    const resultBox = (await resultTab.boundingBox())!;
    const archiveBox = (await archive.boundingBox())!;
    expect(specBox.x + specBox.width).toBeLessThanOrEqual(optionsBox.x);
    expect(optionsBox.x + optionsBox.width).toBeLessThanOrEqual(resultBox.x);
    expect(resultBox.x + resultBox.width).toBeLessThanOrEqual(archiveBox.x);
    expect(Math.abs(resultBox.y - archiveBox.y)).toBeLessThan(10);
    expect(usageReads).toBe(0);

    const source = panel.getByTestId('panel-source');
    const outputType = panel.getByTestId('flow-node-output-type');
    await expect(outputType).toBeVisible();
    const descriptionBox = (await source.boundingBox())!;
    const outputTypeBox = (await outputType.boundingBox())!;
    const criteriaBox = (await panel.getByTestId('flow-node-criteria').boundingBox())!;
    expect(descriptionBox.y + descriptionBox.height).toBeLessThanOrEqual(outputTypeBox.y);
    expect(outputTypeBox.y + outputTypeBox.height).toBeLessThanOrEqual(criteriaBox.y);
    await source.fill('Draft greeting instructions');
    await expect.poll(() => task.body).toBe('Draft greeting instructions');
    await source.evaluate(element => { element.setAttribute('data-task-draft', 'retained'); });

    await optionsTab.click();
    await expect(source).toBeHidden();
    await expect(panel.getByLabel('Task folder')).toBeHidden();
    await expect(outputType).toBeHidden();

    await resultTab.click();
    const costs = panel.getByTestId('flow-node-costs');
    await expect(costs).toHaveText('$1.23 · 12.4K in / 3.1K out');
    const initialReads = usageReads;
    await expect(source).toBeHidden();
    await expect(panel.getByTestId('flow-node-output-type')).toBeHidden();
    await expect(archive).toBeVisible();
    const result = panel.getByTestId('flow-node-result');
    await result.locator('summary').click();
    await expect(result.locator('pre')).toBeVisible();
    expect(JSON.parse((await result.locator('pre').textContent())!)).toEqual({ message: 'Hello' });
    await costs.hover();
    await expect(page.getByRole('tooltip')).toContainText('Cache read: 8,000');
    await expect(page.getByRole('tooltip')).toContainText('Reasoning: 500');

    await specTab.click();
    await expect(source).toBeVisible();
    await expect(source).toHaveValue('Draft greeting instructions');
    await expect(source).toHaveAttribute('data-task-draft', 'retained');
    await expect(result).toHaveCount(0);
    costUsdMicros = 2_460_000;
    await resultTab.click();
    await expect(costs).toHaveText('$2.46 · 12.4K in / 3.1K out');
    expect(usageReads).toBeGreaterThan(initialReads);

    await page.reload();
    await page.locator('[data-flow-node-id="writer"]').click();
    await expect(source).toHaveValue('Draft greeting instructions');

    await page.locator('[data-flow-node-id="reviewer"]').click();
    await expect(specTab).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByTestId('flow-node-title')).toHaveValue('Review the greeting');
    await resultTab.click();
    await expect(costs).toHaveCount(0);
    await result.locator('summary').click();
    await expect(result.locator('pre')).toHaveText('"Approved"');

    await page.locator('[data-flow-node-id="writer"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove node…' }).click();
    const removal = page.getByRole('dialog', { name: 'Remove “Write a greeting”?' });
    await expect(removal.getByRole('button', { name: 'Delete' })).toBeEnabled();
    await expect(removal.getByRole('button', { name: 'Archive' })).toBeEnabled();
    await removal.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('[data-flow-node-id="writer"]')).toBeVisible();
});
