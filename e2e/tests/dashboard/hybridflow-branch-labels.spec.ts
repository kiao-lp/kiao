import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('edits a label per linked successor and restores limiter defaults after clearing', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 1440, height: 850 });
    const api = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(api, { data: { name: `Branches ${crypto.randomUUID()}` } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = `${api}/${board.slug}`;
    const [choice, publish, review, limit, retry, end] = Array.from({ length: 6 }, () => crypto.randomUUID());
    const label = (target: string) => page.locator(`[data-testid="branch-label"][data-to="${target}"]`);
    const select = (id: string) => page.locator(`[data-flow-node-id="${id}"]`).click();
    const field = (name: string) => page.getByRole('textbox', { name: `Branch label for ${name}`, exact: true });
    const edit = async (id: string, name: string, text: string) => {
        const input = field(name);
        await input.fill(text);
        const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/flow-nodes/' + id));
        await input.press('Enter');
        const result = await saved;
        expect(result.ok(), await result.text()).toBe(true);
        expect(Object.keys(result.request().postDataJSON())).toEqual(['branchLabels']);
    };
    try {
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: choice, type: 'exclusive-gateway', title: 'Approved?', spot: { x: 35, y: 150 },
                onSuccess: { flowNodes: [publish, review] },
                routes: [{ condition: 'input.ok', flowNode: publish }, { condition: 'true', flowNode: review }] },
            { id: publish, type: 'shutdown', title: 'Publish', spot: { x: 350, y: 25 } },
            { id: review, type: 'shutdown', title: 'Review', spot: { x: 350, y: 285 } },
            { id: limit, type: 'limiter', title: 'Limit', spot: { x: 350, y: 520 }, onSuccess: { flowNodes: [retry, end] } },
            { id: retry, type: 'shutdown', title: 'Retry', spot: { x: 35, y: 400 } },
            { id: end, type: 'shutdown', title: 'Stop', spot: { x: 35, y: 630 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        await expect(label(retry)).toHaveText('>0');
        await expect(label(end)).toHaveText('0');
        await expect(label(publish)).toHaveCount(0);
        await select(choice);
        await expect(field('Publish')).toHaveValue('');
        await field('Publish').focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Branch label' })).toContainText('32 characters');
        expect(await field('Publish').evaluate(el => el.closest('[title]'))).toBeNull();
        await edit(choice, 'Publish', 'oui');
        await edit(choice, 'Review', 'non');
        await expect(label(publish)).toHaveText('oui');
        await expect(label(review)).toHaveText('non');
        await select(limit);
        const passes = page.getByRole('combobox', { name: 'Passes left', exact: true });
        await passes.focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Passes left' })).toHaveText('Passes left *');
        expect(await passes.evaluate(el => el.closest('[title]:not([title=""])'))).toBeNull();
        await edit(limit, 'Passes left', 'again');
        await page.reload();
        await expect(label(retry)).toHaveText('again');
        await expect(label(end)).toHaveText('0');
        await expect(label(publish)).toHaveText('oui');
        await expect(label(review)).toHaveText('non');
        await select(limit);
        await edit(limit, 'Passes left', '');
        await expect(label(retry)).toHaveText('>0');
        await select(choice);
        await edit(choice, 'Publish', '');
        await expect(label(publish)).toHaveCount(0);
        await expect(label(review)).toHaveText('non');
        await expect(page.getByLabel('Route 1 CEL condition')).toHaveValue('input.ok');
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
