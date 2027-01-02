import { HARNESS_PROTOCOL_VERSION, type HarnessChainRun } from '../../../reference/kiao-worker/src/harness-types';
import { test, expect, type Locator } from '../harness';

const runs: HarnessChainRun[] = [
    {
        id: 'suspended', name: 'Paused review', state: 'suspended', path: 'review', chat: 'paused-chat',
        startedAt: 1000, rootFlowNodeId: 'prepare-paused', flowNodeId: 'review-paused',
        flowNodes: [
            { id: 'prepare-paused', title: 'Prepare', status: 'done', played: true },
            { id: 'review-paused', title: 'Review', status: 'interrupted', current: true },
        ],
    },
    {
        id: 'ended', name: 'Completed review', state: 'ended', path: 'review', chat: 'completed-chat',
        startedAt: 2000, endedAt: 3000, rootFlowNodeId: 'prepare-ended', flowNodeId: 'review-ended',
        flowNodes: [
            { id: 'prepare-ended', title: 'Prepare', status: 'done', played: true },
            { id: 'review-ended', title: 'Review', status: 'done', played: true },
        ],
    },
];

const drawn = (button: Locator) => expect.poll(() => button.evaluate(element =>
    element.checkVisibility({ opacityProperty: true }),
));

test.beforeEach(async ({ page }) => {
    await page.route(/\/api\/files\/config\/dashboard-view-state(?:-small)?\.json$/, route => route.fulfill({ json: {
        version: 1, folders: {}, files: {},
        global: { toolBars: {
            off: [], width: {}, placement: { 'hybridflow-ui-chain-runs': 'left' },
            selected: { left: 'hybridflow-ui-chain-runs' },
        } },
    } }));
    await page.route('**/hybridflow-runner/chain-runs', route => route.fulfill({ json: { runs } }));
    await page.routeWebSocket('**/api/ws/hybridflow-runner', socket => {
        socket.send(JSON.stringify({ type: 'hello', protocolVersion: HARNESS_PROTOCOL_VERSION, chainRuns: runs }));
    });
});

test('reveals desktop actions on hover and keyboard focus with bold tooltip names', async ({ page }) => {
    await page.goto('welcome.md');
    for (const [id, action, name, detail] of [
        ['suspended', 'Resume', 'Paused review', 'same conversation'],
        ['ended', 'Restart', 'Completed review', 'original node'],
    ]) {
        const row = page.getByTestId(`chain-run-${id}`);
        const button = row.getByRole('button', { name: `${action} ${name}` });
        const tooltip = page.getByRole('tooltip').filter({ hasText: detail });
        await drawn(button).toBe(false);
        await row.hover();
        await drawn(button).toBe(true);
        await button.hover();
        await expect(tooltip.locator('strong').first()).toHaveText(action);
        await expect(button).not.toHaveAttribute('title');

        await page.mouse.move(0, 0);
        await drawn(button).toBe(false);
        await row.getByRole('button', { name: `Open the chat of ${name}` }).focus();
        await page.keyboard.press('Tab');
        await expect(button).toBeFocused();
        await drawn(button).toBe(true);
        await expect(tooltip.locator('strong').first()).toHaveText(action);
    }
});

test.describe('with touch input', () => {
    test.use({ hasTouch: true, viewport: { width: 660, height: 800 } });

    test('shows each run action before touch and sends it for the correct run', async ({ page }) => {
        await page.goto('welcome.md');
        await expect(page.getByTestId('chain-run-flow-node-review-paused')).toBeVisible();
        const resume = page.getByRole('button', { name: 'Resume Paused review' });
        const restart = page.getByRole('button', { name: 'Restart Completed review' });
        await drawn(resume).toBe(true);
        await drawn(restart).toBe(true);

        await page.getByTestId('chain-run-toggle-ended').tap();
        await expect(page.getByTestId('chain-run-flow-node-review-ended')).toBeVisible();
        for (const [button, action, body] of [
            [resume, 'resume', { runId: 'suspended', startTurn: true }],
            [restart, 'restart', { runId: 'ended' }],
        ] as const) {
            const url = `**/hybridflow-runner/chain-runs/${action}`;
            await page.route(url, route => route.fulfill({ json: {} }));
            const requested = page.waitForRequest(url);
            await button.tap();
            expect((await requested).postDataJSON()).toEqual(body);
        }
    });
});
