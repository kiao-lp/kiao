import { publishTestAgent, removeTestAgent } from '../conversationAgents';
import { test, expect, workerApi, resetViewState, flushViewState } from '../harness';

test('controls task status and agent labels independently from Board settings', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 845, height: 795 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: `Task card display ${crypto.randomUUID()}` } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = `${api}/${board.id}`;
    let agentId: string | undefined;
    try {
        const agent = await publishTestAgent(request, { name: 'Card display reviewer', harness: 'claude' });
        agentId = agent.id;
        const nodes = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            {
                title: 'Review sources', type: 'ai', status: 'blocked', spot: { x: 30, y: 30 },
                body: 'Review the sources.',
                settings: { agent: agent.id, harness: 'claude', model: 'haiku', effort: 'low', permission: 'manual', folder: '/' },
            },
            { title: 'Read feedback', type: 'human', status: 'done', spot: { x: 30, y: 180 }, assignee: 'Alex' },
        ] } });
        expect(nodes.ok(), await nodes.text()).toBe(true);

        const settings = page.getByTestId('tool-bar-right');
        const options = settings.getByRole('tab', { name: 'Options', exact: true });
        const group = settings.getByRole('group', { name: 'Cards and links' });
        const statuses = group.getByRole('checkbox', { name: 'Show statuses' });
        const agents = group.getByRole('checkbox', { name: 'Show agents' });
        const openOptions = async () => {
            if (!await options.isVisible()) await page.getByRole('button', { name: 'Board settings' }).click();
            await options.click();
        };
        const ai = page.getByTestId('flow-node-card').filter({ hasText: 'Review sources' });
        const human = page.getByTestId('flow-node-card').filter({ hasText: 'Read feedback' });
        const aiStatus = ai.getByTestId('flow-node-card-state');
        const humanStatus = human.getByTestId('flow-node-card-state');
        const agentName = ai.getByText(agent.name, { exact: true });

        await page.goto('hybridflow/boards/' + board.slug);
        await openOptions();
        await expect(group.getByRole('checkbox')).toHaveCount(3);
        await expect(group.locator('label svg')).toHaveCount(3);
        await expect(group.getByRole('checkbox', { name: 'Show output schema links' })).toBeChecked();
        await expect(statuses).toBeChecked();
        await expect(agents).toBeChecked();
        await expect(aiStatus).toHaveText('Blocked');
        await expect(humanStatus).toHaveText('Done');
        await expect(agentName).toBeVisible();
        const blockedColor = await ai.evaluate(card => getComputedStyle(card).borderTopColor);

        await statuses.click();
        await expect(statuses).not.toBeChecked();
        await expect(aiStatus).toHaveCount(0);
        await expect(humanStatus).toHaveCount(0);
        await expect(ai).not.toHaveCSS('border-top-color', blockedColor);
        await expect(agentName).toBeVisible();

        await agents.click();
        await expect(agents).not.toBeChecked();
        await expect(agentName).toHaveCount(0);
        await expect(human.getByText('Alex', { exact: true })).toBeVisible();

        await page.reload();
        await openOptions();
        await expect(statuses).not.toBeChecked();
        await expect(agents).not.toBeChecked();
        await expect(aiStatus).toHaveCount(0);
        await expect(agentName).toHaveCount(0);

        await statuses.focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Show statuses' })).toBeVisible();
        await statuses.press('Space');
        await expect(aiStatus).toHaveText('Blocked');
        await expect(agentName).toHaveCount(0);
    } finally {
        await request.delete(path);
        if (agentId) await removeTestAgent(request, agentId);
        if (page.url().includes('/dashboard/')) await flushViewState(page);
        await resetViewState();
    }
});
