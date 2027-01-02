import type { Route } from '@playwright/test';
import { test, expect, resetViewState, workerApi, type Page } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

test('saves stalled turn retries independently for Codex and all Pi profiles', async ({ page, request }) => {
    // Exercise both panel types with a real worker, without needing a local Codex CLI.
    await page.route('**/hybridflow-runner/harness-models', route => route.fulfill({ json: [
        { value: 'codex', label: 'Codex' }, { value: 'pi', label: 'Pi' },
    ] }));
    await page.route('**/hybridflow-runner/harness-models/codex', route => route.fulfill({
        json: { models: [], activeModels: [], defaultModel: '' },
    }));
    const endpoint = `${workerApi()}/hybridflow-runner/harness-retry`;
    const initial = await Promise.all(['codex', 'pi'].map(async id => (await request.get(`${endpoint}/${id}`)).json()));
    const checkbox = page.getByRole('checkbox', { name: 'Retry stalled turns', exact: true });
    try {
        await page.goto('works?tool=harness-models-codex');
        await expect(checkbox).toBeVisible();
        await expect(checkbox).not.toBeChecked();
        await expect(page.getByText('No models are available from this harness.')).toBeVisible();
        await checkbox.focus();
        const help = page.getByRole('tooltip').filter({ hasText: '8 minutes without activity' });
        await expect(help).toBeVisible();
        expect(await checkbox.evaluate(el => el.closest('[title]'))).toBeNull();
        await checkbox.press('Space');
        await expect(checkbox).toBeChecked();
        await page.reload();
        await expect(checkbox).toBeChecked();
        await page.route('**/config/dashboard-view-state*.json', route => route.fulfill({
            json: { version: 1, global: { theme: 'dark' }, folders: {}, files: {} },
        }));
        await page.goto('works?tool=harness-profiles');
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(page.getByTestId('harness-profiles-panel')).toBeVisible();
        await expect(checkbox).toBeVisible();
        await expect(checkbox).not.toBeChecked();
        await page.setViewportSize({ width: 490, height: 720 });
        await expect(checkbox).toBeInViewport();
        await checkbox.click();
        await expect(checkbox).toBeChecked();
        await expect(checkbox).toBeEnabled();
        await expect.poll(async () => (await request.get(`${endpoint}/pi`)).json()).toEqual({ retryStalledTurns: true });
        await checkbox.click();
        await expect(checkbox).not.toBeChecked();
        expect(await (await request.get(`${endpoint}/codex`)).json()).toEqual({ retryStalledTurns: true });
    } finally {
        await Promise.all(['codex', 'pi'].map((id, i) => request.put(`${endpoint}/${id}`, { data: initial[i] })));
    }
});

test('renders the harness title and model names in the panel', async ({ page }) => {
    await page.route('**/hybridflow-runner/harness-models', route => route.fulfill({
        json: [{ value: 'codex', label: 'Codex' }],
    }));
    await page.route('**/hybridflow-runner/harness-models/codex', route => route.fulfill({
        json: {
            models: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }],
            activeModels: ['gpt-6.2-sol'], defaultModel: 'gpt-6.2-sol',
        },
    }));
    await page.goto('works');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Extensions and Components…' }).click();
    await page.getByTestId('toolbox-row-codex-cli').getByRole('button', { name: 'Configure Codex (harness)', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Codex (harness)' });
    const name = dialog.getByRole('rowheader', { name: /GPT-6\.2 Sol/ });
    await expect(name).toBeVisible();
    await expect(name).not.toHaveCSS('font-size', '0px');
    await expect(dialog.getByText('gpt-6.2-sol', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Codex (harness)', { exact: true })).toBeVisible();
});

const openConversationPicker = async (page: Page) => {
    await page.goto('works');
    const right = page.getByTestId('tool-bar-side-right');
    await expect(async () => {
        if (!await right.isVisible()) await page.getByRole('button', { name: 'Show the right column', exact: true }).click({ timeout: 1500 });
        await expect(right).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 10000 });
    await right.getByRole('tab', { name: 'Conversations', exact: true }).click();
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    return page.getByRole('dialog', { name: 'New conversation' });
};

test('keeps six effort buttons on one line per model without stretching the columns', async ({ page }) => {
    const activeModels = ['gpt-6.2-sol', 'gpt-6.3-astra'];
    const efforts = ['Low', 'Medium', 'High', 'X-High', 'Max', 'Ultra'].map(label => ({
        value: label.toLowerCase().replace('-', ''), label,
    }));
    const agents = ['Accessibility reviewer', 'Developer', 'Planner'].map((name, i) => {
        const id = `reviewer-${i}`;
        const published = { agentId: id, name, harnesses: ['codex'], version: '1.0.0', commit: 'a'.repeat(40) };
        return { id, name, harnesses: published.harnesses, published };
    });
    await page.route('**/api/agentic/agents', route => route.fulfill({ json: { agents } }));
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        harnesses: [{ value: 'codex', label: 'Codex', activeModels, efforts }],
    } }));

    const dialog = await openConversationPicker(page);
    const row = dialog.getByRole('row').filter({ hasText: 'Developer' });
    const buttons = row.getByRole('button');
    await expect(buttons).toHaveCount(12);
    await expect(buttons.last()).toBeInViewport({ ratio: 1 });
    const { lines, gap, buttonWidth } = await buttons.evaluateAll(nodes => {
        const rects = nodes.map(node => node.getBoundingClientRect());
        return {
            lines: new Set(rects.map(rect => rect.top)).size,
            gap: rects[6].left - rects[5].right,
            buttonWidth: rects[0].width,
        };
    });
    expect(lines).toBe(1);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(buttonWidth);

    await page.setViewportSize({ width: 390, height: 740 });
    await buttons.nth(10).scrollIntoViewIfNeeded();
    await buttons.nth(10).press('Tab');
    await expect(buttons.last()).toBeFocused();
    await expect(buttons.last()).toBeInViewport({ ratio: 1 });
});

test('keeps the conversation picker usable while the agent catalogue refreshes', async ({ page }) => {
    const published = {
        agentId: 'reviewer', name: 'Reviewer', harnesses: ['claude'],
        version: '1.0.0', commit: 'a'.repeat(40),
    };
    const reviewer = { id: published.agentId, name: published.name, harnesses: published.harnesses, published };
    const reads: Route[] = [];
    const starts: Route[] = [];
    await page.clock.install();
    await page.route('**/api/agentic/agents', route => { reads.push(route); });
    await page.route('**/hybridflow-runner/conversations', route => {
        if (route.request().method() === 'POST') { starts.push(route); return; }
        return route.continue();
    });
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        harnesses: [{
            value: 'claude', activeModels: ['haiku'], efforts: [{ value: 'high', label: 'High' }],
            models: [{ value: 'haiku', label: 'Haiku', efforts: [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }] }],
        }],
    } }));

    const dialog = await openConversationPicker(page);
    const loading = dialog.getByRole('status', { name: 'Loading agent and model options' });
    const choice = dialog.getByRole('button', { name: 'Reviewer · Claude Code / haiku · Medium effort' });
    await expect(loading).toBeVisible();
    await expect.poll(() => reads.length).toBe(1);
    await reads[0].fulfill({ json: { agents: [reviewer] } });
    await expect(choice).toHaveText('Med');
    await expect(dialog.getByRole('button', { name: /High effort$/ })).toHaveCount(0);

    await page.clock.fastForward(20_000);
    await expect.poll(() => reads.length).toBe(2);
    await choice.click({ trial: true, timeout: 5000 });
    await expect(loading).toHaveCount(0);

    await reads[1].fulfill({ json: { agents: [] } });
    const empty = dialog.getByText('Publish an agent in Agents.');
    await expect(empty).toBeVisible();
    await page.clock.fastForward(20_000);
    await expect.poll(() => reads.length).toBe(3);
    await expect(empty).toBeVisible();
    await expect(loading).toHaveCount(0);
    await reads[2].fulfill({ json: { agents: [reviewer] } });
    await expect(choice).toBeVisible();

    await choice.click();
    await expect(choice).toHaveAttribute('aria-busy', 'true');
    await expect(choice).toBeDisabled();
    const low = dialog.getByRole('button', { name: 'Reviewer · Claude Code / haiku · Low effort' });
    await expect(low).toHaveAttribute('aria-busy', 'false');
    await expect(low).toBeDisabled();
    await expect(dialog.getByText('Starting conversation…')).toBeVisible();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0].request().postDataJSON()).toMatchObject({
        agentId: 'reviewer', harness: 'claude', model: 'haiku', effort: 'medium',
    });
    await starts[0].fulfill({ status: 503, json: { error: 'Service unavailable' } });
    await expect(choice).toBeEnabled();
});

test('saves the active models and uses the chosen column for a conversation', async ({ page, request }) => {
    test.skip(process.env.E2E_CLAUDE_PERMISSIONS !== '1', 'requires the controlled Claude CLI fixture');
    const endpoint = `${workerApi()}/hybridflow-runner/harness-models/claude`;
    const initial = await request.get(endpoint);
    expect(initial.ok()).toBe(true);
    const { activeModels, defaultModel } = await initial.json();
    const agent = await publishTestAgent(request, { name: 'Model picker reviewer', harness: 'claude' });
    const conversations = `${workerApi()}/hybridflow-runner/conversations`;
    let createdId: string | undefined;
    const openModels = async () => {
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Extensions and Components…' }).click();
        await page.getByTestId('toolbox-row-claude-cli').getByRole('button', { name: 'Configure Claude Code (harness)', exact: true }).click();
        return page.getByTestId('harness-models-panel-claude');
    };
    try {
        await page.goto('works');
        const panel = await openModels();
        await expect(panel.getByRole('radio', { name: 'Use opus by default' })).toBeChecked();
        await expect(panel.getByRole('checkbox', { name: 'Activate fable' })).not.toBeChecked();
        await panel.getByRole('checkbox', { name: 'Activate fable' }).click();
        await panel.getByRole('radio', { name: 'Use fable by default' }).click();
        await panel.getByRole('checkbox', { name: 'Activate opus' }).click();
        await expect.poll(async () => (await request.get(endpoint)).json()).toMatchObject({
            activeModels: ['sonnet', 'haiku', 'fable'], defaultModel: 'fable',
        });

        await page.reload();
        const reopened = await openModels();
        await expect(reopened.getByRole('radio', { name: 'Use fable by default' })).toBeChecked();
        await expect(reopened.getByRole('checkbox', { name: 'Activate opus' })).not.toBeChecked();
        if (!await page.getByTestId('tool-bar-side-right').count()) {
            await page.getByTestId('bar-toggle-right').click();
        }
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.getByRole('button', { name: 'New conversation', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'New conversation' });
        await expect(dialog.getByRole('columnheader', { name: 'Claude Code / fable' })).toBeVisible();
        await expect(dialog.getByRole('columnheader', { name: 'Claude Code / opus' })).toHaveCount(0);
        const low = dialog.getByRole('button', { name: `${agent.name} · Claude Code / haiku · Low effort` });
        const medium = dialog.getByRole('button', { name: `${agent.name} · Claude Code / haiku · Medium effort` });
        await page.setViewportSize({ width: 420, height: 740 });
        await low.scrollIntoViewIfNeeded();
        await low.press('Tab');
        await expect(medium).toBeFocused();
        expect(await medium.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        })).toBe(true);
        await expect(page.getByRole('tooltip').filter({ hasText: 'Medium reasoning effort' })).toBeVisible();
        expect(await medium.evaluate(el => el.closest('[title]'))).toBeNull();
        expect(await medium.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
        const [created] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/hybridflow-runner/conversations')),
            medium.press('Enter'),
        ]);
        expect(created.status(), await created.text()).toBe(201);
        const conversation = await created.json();
        createdId = conversation.id;
        expect(conversation).toMatchObject({
            harness: 'claude', model: 'haiku', effort: 'medium',
            agentVersion: { agentId: agent.id, harnesses: ['claude'], resolvedModel: 'haiku', resolvedEffort: 'medium' },
        });
    } finally {
        if (createdId) await request.delete(`${conversations}/${createdId}`);
        await removeTestAgent(request, agent.id);
        await request.put(endpoint, { data: { activeModels, defaultModel } });
    }
});

test('closes the agent picker on an existing AI task after cancellation or selection', async ({ page }) => {
    const stamp = { createdAt: '2026-10-19T08:00:00Z', updatedAt: '2026-10-19T08:00:00Z', revision: 1 };
    const agents = ['Writer', 'Reviewer'].map(name => {
        const id = name.toLowerCase();
        const harnesses = ['claude'];
        return { id, name, harnesses, ...stamp, published: {
            agentId: id, name, harnesses, version: '1.0.0', publishedAt: stamp.updatedAt,
        } };
    });
    const task = {
        id: 'review', title: 'Review the result', type: 'ai', status: 'ready', spot: { x: 100, y: 100 }, ...stamp,
        settings: { agent: 'writer', harness: 'claude', model: 'haiku', effort: 'low', permission: 'manual', folder: '/' },
    };
    const selectedSettings = { ...task.settings, agent: 'reviewer', model: 'sonnet', effort: 'high' };
    const board = {
        board: { id: 'task-model', slug: 'task-model', name: 'Task model', archived: false, ...stamp },
        flowNodes: [task], workflows: [], cursor: 0,
    };
    const writes: unknown[] = [];
    await page.route('**/api/agentic/agents', route => route.fulfill({ json: { agents } }));
    const activeModels = ['haiku', 'sonnet'];
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: { harnesses: [{
        value: 'claude', label: 'Claude', activeModels, defaultModel: 'haiku',
        models: activeModels.map(value => ({ value, label: value })),
        efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
        permissionModes: [{ value: 'manual', label: 'Manual' }],
    }] } }));
    await page.route('**/api/hybridflow/**', async route => {
        const path = new URL(route.request().url()).pathname.slice('/api/hybridflow'.length);
        if (path === '/boards/task-model/flow-nodes/review' && route.request().method() === 'PATCH') {
            const patch = route.request().postDataJSON();
            writes.push(patch);
            Object.assign(task, patch, { revision: task.revision + 1 });
            await route.fulfill({ json: task });
        } else if (path === '/boards/task-model') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/runners') {
            await route.fulfill({ json: { runners: [] } });
        } else if (path === '/changes') {
            await route.fulfill({ status: 204 });
        } else {
            await route.fulfill({ status: 404 });
        }
    });

    await page.goto('hybridflow/boards/task-model');
    await page.getByTestId('flow-node-card').dblclick();
    await page.getByTestId('flow-node-panel').getByRole('tab', { name: 'Options', exact: true }).click();
    const picker = page.getByTestId('flow-node-agent');
    const dialog = page.getByRole('dialog', { name: 'Choose agent and harness' });
    const initial = dialog.getByRole('button', { name: 'Writer · Claude Code / haiku · Low effort' });
    const choice = dialog.getByRole('button', { name: 'Reviewer · Claude Code / sonnet · High effort' });
    const close = dialog.getByRole('button', { name: 'Close', exact: true });

    await picker.click();
    await expect(initial).toHaveAttribute('aria-pressed', 'true');
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(picker).toContainText('Writer');
    expect(writes).toEqual([]);

    await picker.click();
    await choice.click();
    await expect(dialog).toBeHidden();
    await expect(picker).toContainText('Reviewer · Claude / sonnet');
    await expect.poll(() => writes).toEqual([{ settings: selectedSettings }]);

    await picker.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await close.click();
    await expect(dialog).toBeHidden();
    expect(writes).toEqual([{ settings: selectedSettings }]);
});

test('persists the selected model and effort on a task and highlights that button on reopening', async ({ page, request }) => {
    test.skip(process.env.E2E_CLAUDE_PERMISSIONS !== '1', 'requires the controlled Claude CLI fixture');
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const agent = await publishTestAgent(request, { name: 'Task model reviewer', harness: 'claude' });
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    let boardPath: string | undefined;
    try {
        const created = await request.post(boards, { data: { name: 'Task model selection' } });
        expect(created.ok(), await created.text()).toBe(true);
        const { board } = await created.json();
        boardPath = `${boards}/${board.slug}`;
        const id = crypto.randomUUID();
        const node = await request.post(`${boardPath}/flow-nodes`, { data: { flowNodes: [{
            id, title: 'Review the result', type: 'ai', body: 'Review the proposed change.', spot: { x: 100, y: 100 },
            settings: { agent: agent.id, effort: 'low', permission: 'bypassPermissions', folder: '/' },
        }] } });
        expect(node.ok(), await node.text()).toBe(true);
        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('flow-node-card').dblclick();
        await page.getByTestId('flow-node-panel').getByRole('tab', { name: 'Options', exact: true }).click();
        const picker = page.getByTestId('flow-node-agent');
        await picker.focus();
        const help = page.getByRole('tooltip').filter({ hasText: 'Choose agent, model and effort' });
        await expect(help).toBeVisible();
        await expect(help).toContainText('*');
        await expect(picker.locator('[title]')).toHaveCount(0);
        await picker.click();
        const dialog = page.getByRole('dialog', { name: 'Choose agent and harness' });
        const sonnet = dialog.getByRole('button', { name: `${agent.name} · Claude Code / sonnet · High effort` });
        await sonnet.click();
        await expect(dialog).toBeHidden();
        await expect(picker).toContainText('sonnet');
        await expect.poll(async () => {
            const response = await request.get(`${boardPath}/flow-nodes/${id}`);
            return (await response.json()).settings;
        }).toMatchObject({ agent: agent.id, harness: 'claude', model: 'sonnet', effort: 'high' });
        await picker.click();
        await expect(sonnet).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog.getByRole('button', { pressed: true })).toHaveCount(1);
        await expect(dialog.getByRole('button', { name: `${agent.name} · Claude Code / sonnet · Low effort` })).toHaveAttribute('aria-pressed', 'false');
    } finally {
        if (boardPath) await request.delete(boardPath);
        await removeTestAgent(request, agent.id);
    }
});
