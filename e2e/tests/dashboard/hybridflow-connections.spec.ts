import { test, expect, resetViewState, workerApi } from '../harness';
import type { Page } from '@playwright/test';

// Keep both ends of a drag on the canvas with the side panels open.
test.use({ viewport: { width: 1600, height: 900 } });
test.afterEach(resetViewState);

const stamp = { createdAt: '2026-10-25T08:00:00Z', updatedAt: '2026-10-25T08:00:00Z', revision: 1 };
const node = (id: string, type: string, x: number, y: number, onSuccess = {}) => ({
    id, title: id, type, spot: { x, y }, status: 'ready',
    ...(type === 'scheduler' ? { duration: '1s' } : {}), onSuccess, ...stamp,
});

const manualTask = { ...node('First', 'human', 100, 100, { flowNode: 'Shutdown', mode: 'end' }), status: 'todo' };
const aiTask = {
    ...manualTask, type: 'ai', status: 'ready', body: 'Review the draft.',
    settings: { agent: 'reviewer', effort: 'medium', permission: 'manual', folder: '/' },
};

async function showBoard(page: Page, { invalid = false, first = manualTask, gatewayType = 'gateway' } = {}) {
    const nodes = [
        { ...first },
        node('Second', 'scheduler', 100, 350, invalid ? { flowNode: 'Shutdown' } : {}),
        node('Shutdown', 'shutdown', 450, 100),
        {
            ...node('Gateway', gatewayType, 635, 100),
            title: gatewayType === 'exclusive-gateway' ? 'Exclusive gateway' : 'Parallel gateway',
        },
        node('Left', 'scheduler', 450, 350),
        node('Right', 'scheduler', 635, 350),
    ];
    const board = {
        board: { id: 'connections', slug: 'connections', name: 'Connections', archived: false, ...stamp },
        flowNodes: nodes, workflows: [], cursor: 0,
    };
    const writes: { from: string; to: string }[] = [];
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        const chain = path.match(/^\/boards\/connections\/flow-nodes\/([^/]+)\/chain$/);
        if (path === '/boards/connections/flow-nodes' && route.request().method() === 'POST') {
            const added = route.request().postDataJSON().flowNodes.map((node: (typeof nodes)[number]) => ({
                ...node, status: 'ready', ...stamp,
            }));
            nodes.push(...added);
            await route.fulfill({ json: { flowNodes: added } });
        } else if (chain) {
            const from = decodeURIComponent(chain[1]);
            const to = route.request().postDataJSON().flowNode;
            writes.push({ from, to });
            const node = nodes.find(node => node.id === from)!;
            node.onSuccess = ['gateway', 'exclusive-gateway'].includes(node.type)
                ? { flowNodes: [...((node.onSuccess as { flowNodes?: string[] }).flowNodes ?? []), to] }
                : { flowNode: to, mode: 'end' };
            await route.fulfill({ json: { flowNode: node } });
        } else if (path === '/boards/connections') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/changes') {
            await route.abort();
        } else {
            await route.fulfill({ json: { agents: [], runners: [] } });
        }
    });
    await page.goto('hybridflow/boards/connections');
    await expect(page.locator('[data-flow-node-id="Second"]')).toBeVisible();
    return writes;
}

async function connect(page: Page, from: string, to: string) {
    const source = page.locator(`[data-flow-node-id="${from}"]`).getByTestId('flow-node-card-chain');
    const target = page.locator(`[data-flow-node-id="${to}"]`);
    await source.scrollIntoViewIfNeeded();
    const start = (await source.boundingBox())!;
    const end = (await target.boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
    await page.mouse.up();
}

test('an archived Start releases Preliminary phase for a new Start', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, { data: { name: `Cycle ${crypto.randomUUID().slice(0, 8)}` } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = `${boards}/${board.slug}`;
    const old = crypto.randomUUID(), start = crypto.randomUUID(), task = crypto.randomUUID();
    try {
        const added = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [
            { id: old, type: 'start', title: 'Old Start', spot: { x: 100, y: 320 }, onSuccess: { flowNode: task } },
            { id: start, type: 'start', title: 'Start', spot: { x: 100, y: 100 } },
            { id: task, type: 'hybrid', title: 'Preliminary phase', spot: { x: 420, y: 100 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto(`hybridflow/boards/${board.slug}`);
        const oldCard = page.locator(`[data-flow-node-id="${old}"]`);
        await expect(oldCard).toBeVisible();
        const archived = await request.patch(`${path}/flow-nodes/${old}`, { data: { archived: true } });
        expect(archived.ok(), await archived.text()).toBe(true);
        await expect(oldCard).toHaveCount(0);
        const linked = page.waitForResponse(r => r.url().endsWith(`/flow-nodes/${start}/chain`) && r.request().method() === 'POST');
        await connect(page, start, task);
        const response = await linked;
        expect(response.ok(), await response.text()).toBe(true);
        await page.reload();
        await expect(page.locator(`[data-flow-node-id="${start}"]`)).toBeVisible();
        await expect(oldCard).toHaveCount(0);
        const active = await (await request.get(path)).json();
        expect(active.flowNodes).toHaveLength(2);
        expect(active.flowNodes.find((n: { id: string }) => n.id === start).onSuccess.flowNode).toBe(task);
        const restore = await request.patch(`${path}/flow-nodes/${old}`, { data: { archived: false } });
        expect(restore.status()).toBe(400);
        const history = await (await request.get(path + '?archived=1')).json();
        expect(history.flowNodes.find((n: { id: string }) => n.id === old))
            .toMatchObject({ archived: true, onSuccess: { flowNode: task } });
    } finally {
        await request.delete(path);
    }
});

for (const first of [
    manualTask,
    { ...manualTask, type: 'hybrid' },
    aiTask,
    { ...node('First', 'system-script', 100, 100), script: 'echo ready', timeoutSeconds: 10 },
    node('First', 'limiter', 100, 100, { flowNodes: ['Shutdown'] }),
]) {
    test(`reveals the ${first.type} action and chain knob only on hover or keyboard focus`, async ({ page }) => {
        await showBoard(page, { first });
        const card = page.locator('[data-flow-node-id="First"]');
        const manual = first.type === 'human' || first.type === 'hybrid';
        const action = card.getByTestId(manual ? 'work-on-flow-node' : 'play-flow-node');
        const knob = card.getByTestId('flow-node-card-chain');
        const expectControls = async (opacity: string) => {
            await expect(action).toHaveCSS('opacity', opacity);
            await expect(knob).toHaveCSS('opacity', opacity);
        };

        await expectControls('0');
        await card.hover();
        await expectControls('1');
        await page.mouse.move(0, 0);
        await expectControls('0');
        await card.focus();
        await page.keyboard.press('Tab');
        await expectControls('1');
    });
}

test.describe('without hover', () => {
    test.use({ hasTouch: true });

    test('keeps task controls visible before the first tap', async ({ page }) => {
        await showBoard(page, { first: aiTask });
        const card = page.locator('[data-flow-node-id="First"]');
        await expect(card.getByTestId('play-flow-node')).toHaveCSS('opacity', '1');
        await expect(card.getByTestId('flow-node-card-chain')).toHaveCSS('opacity', '1');
    });
});

test('reveals gateway and event controls and aligns the event controls with the circle edges', async ({ page }) => {
    await showBoard(page);
    const gatewayKnob = page.locator('[data-flow-node-id="Gateway"]').getByTestId('flow-node-card-chain');
    const event = page.locator('[data-flow-node-id="Second"]');
    const circle = event.getByTestId('flow-node-card-kind');
    const eventKnob = event.getByTestId('flow-node-card-chain');
    const play = event.getByTestId('play-flow-node');

    await expect(gatewayKnob).toHaveCSS('opacity', '0');
    await gatewayKnob.hover();
    await expect(gatewayKnob).toHaveCSS('opacity', '1');
    await expect(eventKnob).toHaveCSS('opacity', '0');
    await expect(play).toHaveCSS('opacity', '0');

    await circle.hover();
    await expect(gatewayKnob).toHaveCSS('opacity', '0');
    await expect(eventKnob).toHaveCSS('opacity', '1');
    await expect(play).toHaveCSS('opacity', '1');

    const circleBox = (await circle.boundingBox())!;
    const playBox = (await play.boundingBox())!;
    const knobBox = (await eventKnob.boundingBox())!;
    const centerY = circleBox.y + circleBox.height / 2;
    expect(playBox.x + playBox.width / 2).toBeCloseTo(circleBox.x, 0);
    expect(knobBox.x + knobBox.width / 2).toBeCloseTo(circleBox.x + circleBox.width, 0);
    expect(playBox.y + playBox.height / 2).toBeCloseTo(centerY, 0);
    expect(knobBox.y + knobBox.height / 2).toBeCloseTo(centerY, 0);

    await page.mouse.move(0, 0);
    await expect(play).toHaveCSS('opacity', '0');
    await play.hover();
    await expect(play).toHaveCSS('opacity', '1');
    await expect(eventKnob).toHaveCSS('opacity', '1');

    await page.mouse.move(0, 0);
    await event.focus();
    await page.keyboard.press('Tab');
    await expect(play).toBeFocused();
    await expect(play).toHaveCSS('opacity', '1');
    await expect(page.getByRole('tooltip').getByText('Play', { exact: true })).toBeVisible();
});

test('limits task inputs in the editor and drag while allowing parallel gateway joins and forks', async ({ page }) => {
    const writes = await showBoard(page);
    await page.locator('[data-flow-node-id="Second"]').click();
    await page.getByRole('combobox', { name: 'On success', exact: true }).click();
    await expect(page.locator('.ant-select-dropdown').getByText('Shutdown', { exact: true })).toHaveCount(0);
    await expect(page.locator('.ant-select-dropdown').getByText('Parallel gateway', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await connect(page, 'Second', 'Shutdown');
    expect(writes).toEqual([]);
    await connect(page, 'Second', 'Gateway');
    await expect.poll(() => writes.length).toBe(1);
    await connect(page, 'First', 'Gateway');
    await expect.poll(() => writes.length).toBe(2);
    await connect(page, 'Gateway', 'Left');
    await expect.poll(() => writes.length).toBe(3);
    await connect(page, 'Gateway', 'Right');
    await expect.poll(() => writes.length).toBe(4);
    await expect(page.locator('[data-flow-node-id="Shutdown"]').getByTestId('flow-node-card-chain')).toHaveCount(0);
});

test('offers an exclusive gateway as a target after the first predecessor is linked', async ({ page }) => {
    const writes = await showBoard(page, { gatewayType: 'exclusive-gateway' });
    await connect(page, 'First', 'Gateway');
    await expect.poll(() => writes.length).toBe(1);

    await page.locator('[data-flow-node-id="Second"]').click();
    await page.getByRole('combobox', { name: 'On success', exact: true }).click();
    await expect(page.locator('.ant-select-dropdown').getByText('Exclusive gateway', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await connect(page, 'Second', 'Gateway');
    await expect.poll(() => writes).toEqual([
        { from: 'First', to: 'Gateway' },
        { from: 'Second', to: 'Gateway' },
    ]);
});

test('creates a playable Start event and only links it outwards', async ({ page }) => {
    const writes = await showBoard(page);
    await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 325, y: 250 } });
    const created = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/boards/connections/flow-nodes'));
    await page.getByRole('menuitem', { name: 'New Start' }).click();
    const [event] = (await created).postDataJSON().flowNodes;
    expect(event.type).toBe('start');
    const start = page.locator(`[data-flow-node-id="${event.id}"]`);
    await expect(start).toHaveAttribute('data-shape', 'circle');
    await expect(start.getByTestId('play-flow-node')).toBeVisible();

    await connect(page, 'Second', event.id);
    await connect(page, event.id, 'Left');
    await expect.poll(() => writes).toEqual([{ from: event.id, to: 'Left' }]);
});

test('keeps the conversation and outgoing connector available while a task runs', async ({ page }) => {
    const first = { ...aiTask, status: 'running', chat: 'conversation-1' };
    const writes = await showBoard(page, { first });
    const task = page.locator('[data-flow-node-id="First"]');
    const chat = task.getByTestId('flow-node-card-chat');
    const connector = task.getByTestId('flow-node-card-chain');
    await expect(chat).toHaveCSS('opacity', '1');
    await expect(connector).toHaveCSS('opacity', '0');
    await task.hover();
    await expect(connector).toHaveCSS('opacity', '1');
    const chatBox = (await chat.boundingBox())!;
    const connectorBox = (await connector.boundingBox())!;
    expect(connectorBox.x + connectorBox.width).toBeLessThanOrEqual(chatBox.x);

    await connect(page, 'First', 'Gateway');
    await expect.poll(() => writes).toEqual([{ from: 'First', to: 'Gateway' }]);
    await expect(chat).toBeVisible();
    await expect(task).toHaveAttribute('data-status', 'running');

    await connect(page, 'First', 'First');
    await expect.poll(() => writes).toEqual([
        { from: 'First', to: 'Gateway' },
        { from: 'First', to: '' },
    ]);
    await expect(connector).not.toHaveAttribute('data-mode');
    await expect(chat).toBeVisible();
});

test('shows an AI task in progress and disables Play while launch is pending', async ({ page }) => {
    const finish = Promise.withResolvers<void>();
    let launches = 0;
    await page.route('**/hybridflow-runner/chain-runs/play', async route => {
        launches++;
        await finish.promise;
        await route.fulfill({ status: 400, body: 'The selected agent is unavailable.' });
    });
    await showBoard(page, { first: aiTask });
    const task = page.locator('[data-flow-node-id="First"]');
    const play = task.getByTestId('play-flow-node');
    await play.click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();

    try {
        const starting = task.getByRole('button', { name: 'Starting the run' });
        await expect(starting).toBeDisabled();
        await expect(starting).toHaveAttribute('aria-busy', 'true');
        await page.mouse.move(0, 0);
        await expect(starting).toHaveCSS('opacity', '1');
        await expect(task.getByTestId('flow-node-card-state')).toHaveText('In progress');
        await expect(play).toHaveCount(0);
        await expect(page.locator('[data-flow-node-id="Second"]').getByTestId('play-flow-node')).toBeEnabled();
        await expect.poll(() => launches).toBe(1);
    } finally {
        finish.resolve();
    }

    await expect(page.getByText('The flow node could not be played: The selected agent is unavailable.')).toBeVisible();
    await expect(task.getByTestId('flow-node-card-state')).toHaveText('Ready');
    await expect(play).toBeEnabled();
});

test('names an invalid downstream join before a chain starts', async ({ page }) => {
    await showBoard(page, { invalid: true });
    let starts = 0;
    page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/chain-runs/play')) starts++;
    });
    await page.locator('[data-flow-node-id="Second"]').getByTestId('play-flow-node').click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByText('“Shutdown” can have only one predecessor. Use a gateway to join branches.', { exact: true })).toBeVisible();
    expect(starts).toBe(0);
});
