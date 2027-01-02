import { test, expect, resetViewState, flushViewState } from '../harness';
import { contrast } from '../contrast';
import { HARNESS_PROTOCOL_VERSION } from '../../../reference/kiao-worker/src/harness-types';
import { KIAO_THEMES } from '../../../reference/kiao-style/src/themes/index';

test.use({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });

test('quota gauges mark current time and refresh datetimes stay local across surfaces', async ({ page }, testInfo) => {
    await resetViewState();
    const reset = '2026-10-23T09:59:32Z';
    await page.clock.setFixedTime(Date.parse(reset) - 150 * 60_000);
    const retry = Date.parse(reset) + 60_000;
    const harnesses = [['claude', 'Claude'], ['codex', 'Codex'], ['vibe', 'Mistral Vibe'], ['pi', 'Pi (Harness)']];
    const modes = [{ value: 'bypassPermissions', label: 'Bypass permissions' }];
    const conversation = {
        id: 'conv-refresh-times', title: 'Mistral Vibe quota', folder: 'works', harness: 'vibe',
        model: 'fixture-model', effort: 'medium', permissionMode: 'bypassPermissions',
        thinking: true, running: false, pinned: false, archived: false, messageCount: 1,
        createdAt: reset, updatedAt: reset,
    };
    const run = {
        id: 'run-refresh-times', name: 'Refresh check', path: 'refresh-times',
        rootFlowNodeId: 'node-refresh-times', flowNodeId: 'node-refresh-times',
        state: 'refreshing', retryAt: retry, startedAt: Date.parse(reset), chat: conversation.id,
    };
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        models: [], efforts: [], permissionModes: modes, defaultHarness: 'vibe',
        harnesses: harnesses.map(([value, label]) => ({ value, label,
            models: [{ value: 'fixture-model', label: 'Fixture' }],
            efforts: [{ value: 'medium', label: 'Medium' }], permissionModes: modes,
        })),
    } }));
    await page.route('**/hybridflow-runner/usage?harness=*', route => {
        const harness = new URL(route.request().url()).searchParams.get('harness');
        return route.fulfill({ json: { windows: [{
            windowMinutes: 300, percentUsed: harness === 'codex' ? 95 : 42,
            resetAtEpochSeconds: Date.parse(reset) / 1000,
        }] } });
    });
    await page.route('**/hybridflow-runner/auth/status?harness=*', route => route.fulfill({ json: { loggedIn: true } }));
    await page.route('**/diskUsage', route => route.fulfill({
        json: { totalSpace: 4 * 1024 ** 3, freeSpace: 3 * 1024 ** 3 },
    }));
    await page.route('**/hybridflow-runner/chain-runs', route => route.fulfill({ json: { runs: [run] } }));
    await page.route('**/hybridflow-runner/conversations?archived=true', route => route.fulfill({ json: [conversation] }));
    await page.route(`**/hybridflow-runner/conversations/${conversation.id}`, route => route.fulfill({ json: {
        ...conversation, messages: [{ id: 'quota-notice', role: 'assistant', at: reset,
            text: `Your usage window resets at ${reset}` }],
    } }));
    await page.routeWebSocket('**/api/ws/hybridflow-runner', socket => {
        socket.send(JSON.stringify({
            type: 'hello', protocolVersion: HARNESS_PROTOCOL_VERSION, serviceInstanceId: 'refresh-times',
            harnesses: harnesses.map(([value]) => value), runningConversations: [], maxConcurrentTurns: 4, chainRuns: [run],
        }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type === 'subscribe') {
                socket.send(JSON.stringify({ type: 'error', conversationId: conversation.id,
                    code: 'cli_error', message: `Your usage window resets at ${reset}` }));
            }
        });
    });
    // Stub hybridflow-store and agentic-resource-manager responses for the Dashboard assembly.
    await page.route('**/api/{hybridflow,agentic}/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/boards/refresh-times')) return route.fulfill({ json: {
            board: { id: 'board-refresh-times', slug: 'refresh-times', name: 'Refresh times',
                createdAt: reset, updatedAt: reset, revision: 1, archived: false },
            flowNodes: [{ id: run.flowNodeId, title: 'Waiting for Mistral Vibe', type: 'ai',
                body: 'Resume the interrupted task.', settings: { agent: 'vibe' },
                spot: { x: 40, y: 40 }, status: 'waiting-refresh', run: run.id, chat: conversation.id,
                createdAt: reset, updatedAt: reset, revision: 1 }],
            workflows: [], cursor: 0,
        } });
        if (path.endsWith('/changes')) return route.fulfill({ status: 503 });
        return route.fulfill({ json: { boards: [], agents: [], runners: [] } });
    });

    try {
        await page.goto('hybridflow/boards/refresh-times');
        await expect(page.getByTestId('flow-node-card-state')).toHaveText(/back at ven\. 23 oct\., 12:00/);
        if (!await page.getByTestId('tool-bar-side-right').count()) await page.getByTestId('bar-toggle-right').click();
        if (!await page.getByTestId('tool-bar-side-left').count()) await page.getByTestId('bar-toggle-left').click();
        await page.getByRole('tab', { name: 'Usage', exact: true }).click();
        const sections = page.locator('.usage-tab').getByRole('region');
        await expect(sections).toHaveCount(harnesses.length + 1);
        const disk = sections.last();
        await expect(disk).toHaveAccessibleName('Disk usage');
        await expect(disk.getByRole('progressbar', { name: 'Disk space used' })).toHaveAttribute('aria-valuenow', '25');
        await expect(disk.locator('.usage-caption')).toHaveText('1 GB / 4 GB used');
        for (const [, label] of harnesses.slice(0, 3)) {
            const section = page.getByRole('region', { name: label, exact: true });
            await section.getByRole('button', { name: `Refresh usage for ${label}` }).click();
            await expect(section.locator('.usage-caption')).toHaveText('reset ven. 23 oct., 11:59');
        }
        for (const { id: theme, label: themeLabel } of KIAO_THEMES) {
            await page.getByRole('button', { name: 'Tools', exact: true }).click();
            await page.getByRole('menuitem', { name: /^Theme\b/ }).hover({ timeout: 10000 });
            await page.getByRole('menuitemradio', { name: themeLabel, exact: true }).click({ timeout: 10000 });
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await expect(page.locator('.ant-dropdown:visible')).toHaveCount(0);
            await page.screenshot({ path: testInfo.outputPath(`usage-time-markers-${theme}.png`), animations: 'disabled' });
            for (const [, label] of harnesses.slice(0, 3)) {
                const section = page.getByRole('region', { name: label, exact: true });
                const marker = await section.locator('.chat-usage-time-rail').evaluate(rail => {
                    const style = getComputedStyle(rail, '::after');
                    const railStyle = getComputedStyle(rail);
                    const bounds = rail.getBoundingClientRect();
                    return {
                        position: style.position, width: parseFloat(style.width), height: parseFloat(style.height),
                        left: parseFloat(style.left) / bounds.width, top: parseFloat(style.top) / bounds.height,
                        barHeight: bounds.height, overflow: railStyle.overflow,
                        ink: style.backgroundColor, rail: railStyle.backgroundColor,
                        fill: getComputedStyle(rail.querySelector('.ant-progress-track')!).backgroundColor,
                        panel: getComputedStyle(rail.closest('.usage-panel')!).backgroundColor,
                    };
                });
                expect(marker.position).toBe('absolute');
                expect(marker.overflow).toBe('visible');
                expect(marker.width).toBeGreaterThanOrEqual(3);
                expect((marker.height - marker.barHeight) / 2).toBeGreaterThanOrEqual(5);
                expect(marker.left).toBeCloseTo(0.5, 3);
                expect(marker.top).toBeCloseTo(0.5, 3);
                for (const [surface, color] of Object.entries({ panel: marker.panel, rail: marker.rail, fill: marker.fill })) {
                    expect(contrast(marker.ink, color), `${theme} ${label} marker on ${surface}`).toBeGreaterThanOrEqual(3);
                }
                expect(contrast(marker.fill, marker.rail), `${theme} ${label} quota fill on rail`).toBeGreaterThanOrEqual(3);
            }
        }
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.locator('.chat-conversation-select').click();
        await page.locator('.chat-conversation-popup').getByText('Mistral Vibe quota', { exact: true }).click();
        await expect(page.locator('.chat-message-markdown')).toHaveText('Your usage window resets at ven. 23 oct., 11:59');
        await expect(page.getByRole('alert')).toContainText('Your usage window resets at ven. 23 oct., 11:59');
        await page.screenshot({ path: testInfo.outputPath('refresh-times.png') });
    } finally {
        await flushViewState(page);
        await resetViewState();
    }
});
