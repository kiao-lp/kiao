import { test, expect, resetViewState, flushViewState } from '../harness';
import type { Locator } from '../harness';
import { HARNESS_PROTOCOL_VERSION } from '../../../reference/kiao-worker/src/harness-types';

/**
 * E2E: a message put on the clipboard as the markdown it was written in.
 *
 * The transcript is a fixture, so no turn reaches a model.
 */

test('resizes a reply table and copies both messages as Markdown', async ({ page }, testInfo) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await resetViewState();
    const at = '2026-10-23T09:00:00Z';
    const conversation = {
        id: 'conv-copy', title: 'Copy source', folder: 'works', harness: 'codex',
        model: 'fixture-model', effort: 'medium', permissionMode: 'bypassPermissions',
        thinking: true, running: false, pinned: false, archived: false, messageCount: 2,
        createdAt: at, updatedAt: at,
    };
    const mode = { value: 'bypassPermissions', label: 'Bypass permissions' };
    const prompt = 'Rewrite ## the README';
    const opening = 'Looking at `README.md`:\n\n```md\n# Old title\n```';
    const closing = 'Found it.\n\n| File | Change |\n| --- | --- |\n| README | Rename the title |\n\n```task-status\ndone\n```';
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        models: [], efforts: [], permissionModes: [mode], defaultHarness: 'codex',
        harnesses: [{ value: 'codex', label: 'Codex',
            models: [{ value: 'fixture-model', label: 'Fixture' }],
            efforts: [{ value: 'medium', label: 'Medium' }], permissionModes: [mode],
        }],
    } }));
    await page.route('**/hybridflow-runner/auth/status?harness=*', route => route.fulfill({ json: { loggedIn: true } }));
    await page.route('**/hybridflow-runner/conversations?archived=true', route => route.fulfill({ json: [conversation] }));
    await page.route(`**/hybridflow-runner/conversations/${conversation.id}`, route => route.fulfill({ json: {
        ...conversation, messages: [
            { id: 'copy-prompt', role: 'user', at, text: prompt },
            { id: 'copy-reply', role: 'assistant', at, text: '', blocks: [
                { kind: 'text', text: opening },
                { kind: 'thinking', text: 'the title is stale' },
                { kind: 'tool_use', name: 'Read', input: '{"file_path": "README.md"}', detail: 'README.md' },
                { kind: 'text', text: closing },
            ] },
        ],
    } }));
    await page.routeWebSocket('**/api/ws/hybridflow-runner', socket => {
        socket.send(JSON.stringify({
            type: 'hello', protocolVersion: HARNESS_PROTOCOL_VERSION, serviceInstanceId: 'chat-copy',
            harnesses: ['codex'], runningConversations: [], maxConcurrentTurns: 4, chainRuns: [],
        }));
    });

    try {
        await page.goto('works');
        await expect(page.getByTestId('tool-bar-center')).toBeVisible();
        if (await page.getByTestId('tool-bar-side-right').count() === 0) await page.getByTestId('bar-toggle-right').click();
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.locator('.chat-conversation-select').click();
        await page.locator('.chat-conversation-popup').getByText('Copy source', { exact: true }).click();

        const copy = (message: Locator) =>
            message.getByRole('button', { name: 'Copy message as markdown' });
        const asked = page.locator('.chat-message--user');
        const answered = page.locator('.chat-message--assistant');
        await expect(answered).toContainText('Found it.');
        await expect(answered.locator('.markdown-task-status')).toHaveText('Done');
        await expect(answered.locator('pre')).toHaveCount(1);

        const table = answered.getByRole('table');
        const width = (column: number) => table.getByRole('columnheader').nth(column).evaluate(cell => cell.getBoundingClientRect().width);
        const first = await width(0);
        const last = await width(1);
        const tableWidth = await table.evaluate(element => element.getBoundingClientRect().width);
        await expect(table.getByRole('button', { name: 'Resize column 2' })).toHaveCount(0);
        const handle = table.getByRole('button', { name: 'Resize column 1' });
        await handle.press('ArrowLeft');
        expect(await width(0)).toBeCloseTo(first - 16, 0);
        expect(await width(1)).toBeCloseTo(last + 16, 0);
        expect(await table.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(tableWidth, 0);
        await handle.press('ArrowRight');
        expect(await width(0)).toBeCloseTo(first, 0);
        expect(await width(1)).toBeCloseTo(last, 0);

        await asked.hover();
        await copy(asked).focus();
        await expect(page.getByRole('tooltip', { name: 'Copy message as markdown' })).toBeVisible();
        await copy(asked).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);

        await answered.hover();
        await copy(answered).click();
        // The prose in order, with the reasoning and the tool call between it left out.
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${opening}\n\n${closing}`);
        await page.screenshot({ path: testInfo.outputPath('chat-copy.png') });
    } finally {
        await flushViewState(page);
        await resetViewState();
    }
});
