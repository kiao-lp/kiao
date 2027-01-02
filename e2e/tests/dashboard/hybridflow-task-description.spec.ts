import type { Route, WebSocketRoute } from '@playwright/test';
import { HARNESS_PROTOCOL_VERSION } from '../../../reference/kiao-worker/src/harness-types';
import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';
import { openShowSubmenu } from './layout-menu';

test.afterEach(async ({ page }) => {
    if (!page.isClosed()) await flushViewState(page);
    await resetViewState();
});

test('keeps AI task fields aligned across the editor tabs', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, { data: { name: `Task form ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = `${boards}/${board.slug}`;
    try {
        const seeded = await request.post(`${path}/flow-nodes`, {
            data: { flowNodes: [{
                type: 'ai', title: 'Review', status: 'ready', containerProfile: 'unavailable-profile',
                tags: ['documentation', 'repository', 'verification', 'configuration', 'accessibility', 'review'],
            }] },
        });
        await expect(seeded).toBeOK();
        const { flowNodes: [task] } = await seeded.json();
        await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${task.id}`);

        const panel = page.getByTestId('flow-node-panel');
        const spec = panel.getByRole('tabpanel', { name: 'Spec', exact: true });
        const title = spec.getByRole('textbox', { name: 'Flow node title' });
        const folder = spec.getByRole('textbox', { name: 'Task folder' });
        const folderFrame = spec.locator('.ant-input-affix-wrapper');
        const runner = spec.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Runner' }) });
        const output = spec.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Output type' }) });
        const location = spec.locator('.kiao-form-row').filter({ has: page.getByRole('textbox', { name: 'Task folder' }) });
        await expect(title).toHaveCSS('height', '23px');
        await expect(runner).toHaveCSS('height', '23px');
        await expect(folderFrame).toHaveCSS('height', '23px');
        await expect(output).toHaveCSS('height', '23px');
        await expect(location).toHaveCSS('column-gap', '7px');
        await expect(spec.locator('.kiao-form-stack')).toHaveCSS('row-gap', '7px');
        await expect(folder).toHaveValue('');
        await folder.fill('/');
        await expect(folder).toHaveValue('/');
        await expect(folderFrame).toHaveCSS('height', '23px');

        const fontFamily = await folder.evaluate(element => getComputedStyle(element).fontFamily);
        const controlSize = await panel.evaluate(el => getComputedStyle(el).getPropertyValue('--kiao-control-font-size').trim());
        expect(parseFloat(controlSize)).toBeGreaterThanOrEqual(14);
        const runnerChoice = runner.locator('.ant-select-placeholder');
        await expect(folder).toHaveCSS('font-size', controlSize);
        await expect(folder).toHaveCSS('font-weight', '400');
        await expect(runnerChoice).toHaveCSS('font-family', fontFamily);
        await expect(runnerChoice).toHaveCSS('font-size', controlSize);
        await expect(runnerChoice).toHaveCSS('font-weight', '400');

        await panel.getByRole('tab', { name: 'Options', exact: true }).click();
        const options = panel.getByRole('tabpanel', { name: 'Options', exact: true });
        const executionSelect = options.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Execution profile' }) });
        const execution = executionSelect.getByRole('combobox');
        const agent = options.getByRole('button', { name: 'Agent', exact: true });
        const complexity = options.getByRole('combobox', { name: 'Complexity' });
        const tags = options.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Flow node tags' }) });
        await expect(agent).toHaveCSS('height', '23px');
        await expect(executionSelect).toHaveCSS('height', '23px');
        await expect(tags).toHaveCSS('height', '23px');
        const chosenProfile = executionSelect.locator('.ant-select-content');
        await expect(chosenProfile).toHaveText('unavailable-profile (unavailable)');
        await execution.press('ArrowDown');
        const unavailable = page.getByRole('option', { name: 'unavailable-profile (unavailable)', exact: true });
        await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
        for (const control of [agent, chosenProfile, unavailable, page.getByRole('option', { name: 'Worker host', exact: true })]) {
            await expect(control).toHaveCSS('font-size', controlSize);
            await expect(control).toHaveCSS('font-family', fontFamily);
            await expect(control).toHaveCSS('font-weight', '400');
        }
        await page.getByRole('option', { name: 'Worker host', exact: true }).click();
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0].containerProfile).toBeFalsy();
        await complexity.press('ArrowDown');
        await complexity.press('Enter');
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0].complexity).toBe(1);

        await panel.getByRole('tab', { name: 'Result', exact: true }).click();
        const result = panel.getByRole('tabpanel', { name: 'Result', exact: true });
        await expect(result.getByText('No result yet.')).toBeVisible();
        await expect(result.locator('.kiao-form-stack')).toHaveCSS('row-gap', '7px');

        await panel.getByRole('tab', { name: 'Spec', exact: true }).click();
        const splitter = (await page.getByTestId('split-resize-right').boundingBox())!;
        const panelWidth = (await panel.boundingBox())!.width;
        const x = splitter.x + splitter.width / 2;
        const y = splitter.y + splitter.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + panelWidth - 220, y);
        await page.mouse.up();
        await expect.poll(async () => {
            const runnerBox = (await runner.boundingBox())!;
            const folderBox = (await folderFrame.boundingBox())!;
            return folderBox.y - runnerBox.y - runnerBox.height;
        }).toBe(7);
        await expect(folder).toHaveValue('/');
    } finally {
        await request.delete(path);
    }
});

for (const mode of ['Title', 'Spec', 'Markdown']) {
    test(`keeps typing at the insertion point in ${mode} across a delayed save echo`, async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        await resetViewState();
        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const created = await request.post(boards, { data: { name: `Typing ${crypto.randomUUID()}` } });
        await expect(created).toBeOK();
        const { board } = await created.json();
        const path = `${boards}/${board.slug}`;
        const title = mode === 'Title';
        const field = title ? 'title' : 'body';
        const initial = title ? 'Review checklist.' : 'Review the\nchecklist.';
        const insertion = initial.indexOf('checklist');
        try {
            const seeded = await request.post(`${path}/flow-nodes`, {
                data: { flowNodes: [{ type: 'human', title: 'Review', [field]: initial, spot: { x: 40, y: 80 } }] },
            });
            await expect(seeded).toBeOK();
            const { flowNodes: [task] } = await seeded.json();
            await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${task.id}`);
            const input = page.getByRole('textbox', { name: title ? 'Flow node title' : 'Task description' });
            await expect(input).toHaveValue(initial);
            let editor = input;
            if (mode === 'Markdown') {
                await page.getByRole('button', { name: 'Open task description' }).click();
                await page.getByRole('button', { name: 'Show Editor' }).click();
                editor = page.getByRole('dialog', { name: 'Task description' }).locator('.cm-content');
            }
            if (mode === 'Markdown') {
                await editor.press('Control+End');
                await editor.press('Home');
            } else {
                await editor.focus();
                await editor.evaluate((element, at) => (element as HTMLInputElement).setSelectionRange(at, at), insertion);
            }

            // Deliver the first edit's board snapshot after the user has erased that edit.
            const boardApi = `/api/hybridflow/boards/${board.id}`;
            let capture!: (route: Route) => void;
            const nextRead = new Promise<Route>(resolve => { capture = resolve; });
            await page.route(`**${boardApi}`, capture, { times: 1 });
            await editor.press('x');
            const read = await nextRead;
            const snapshot = await read.fetch();
            expect((await snapshot.json()).flowNodes[0][field]).toBe(initial.replace('checklist', 'xchecklist'));
            await editor.press('Backspace');
            const caughtUp = page.waitForResponse(async response => response.url().endsWith(boardApi)
                && (await response.json()).flowNodes[0][field] === initial);
            await read.fulfill({ response: snapshot });
            await caughtUp;
            await expect(input).toHaveValue(initial);
            if (mode !== 'Markdown') await expect(input).toHaveJSProperty('selectionStart', insertion);

            await editor.pressSequentially('draft ');
            const expected = initial.replace('checklist', 'draft checklist');
            await expect(input).toHaveValue(expected);
            await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0][field]).toBe(expected);
        } finally {
            await request.delete(path);
        }
    });
}

test('keeps both inputs editable while a long conversation streams', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();

    const at = new Date().toISOString();
    const messages = Array.from({ length: 150 }, (_, index) => ({
        id: `reply-${index}`, role: 'assistant', at, text: `### Earlier reply ${index}\n\n- **Markdown**\n- More details`,
    }));
    const conversation = {
        id: 'conv-typing', title: 'Long conversation', harness: 'claude', folder: '', model: 'fixture',
        running: true, archived: false, pinned: false, messageCount: messages.length, createdAt: at, updatedAt: at,
    };
    await page.route('**/hybridflow-runner/conversations?archived=true', route => route.fulfill({ json: [conversation] }));
    await page.route(`**/hybridflow-runner/conversations/${conversation.id}`, route => route.fulfill({ json: { ...conversation, messages } }));
    let liveSocket: WebSocketRoute | undefined;
    await page.routeWebSocket('**/api/ws/hybridflow-runner', socket => {
        socket.send(JSON.stringify({ type: 'hello', protocolVersion: HARNESS_PROTOCOL_VERSION, chainRuns: [] }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type !== 'subscribe' || !message.conversationIds.includes(conversation.id)) return;
            liveSocket = socket;
            socket.send(JSON.stringify({
                type: 'sync', conversationId: conversation.id, turnId: 'typing', harness: 'claude',
                running: true, userText: 'Keep working', permissionMode: 'manual', startedAt: Date.now(),
                blocks: [{ kind: 'text', text: 'Live reply' }],
            }));
        });
    });

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, { data: { name: `Concurrent typing ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = `${boards}/${board.slug}`;
    try {
        const seeded = await request.post(`${path}/flow-nodes`, {
            data: { flowNodes: [{ type: 'human', title: 'Review', body: 'Review checklist.', chat: conversation.id }] },
        });
        await expect(seeded).toBeOK();
        const { flowNodes: [task] } = await seeded.json();
        await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${task.id}`);
        const description = page.getByRole('textbox', { name: 'Task description' });
        await expect(description).toHaveValue('Review checklist.');

        await page.getByTestId('bar-toggle-center-2').click();
        await openShowSubmenu(page, 'Conversations');
        await page.getByTestId('layout-cell-conversations-center-2').click();
        await page.keyboard.press('Escape');
        const chat = page.getByTestId('tool-bar-center-2');
        await chat.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await chat.locator('.chat-conversation-select').click();
        await page.locator('.chat-conversation-popup').getByText(conversation.title, { exact: true }).click();
        const composer = chat.getByRole('textbox', { name: 'Message for the running turn' });
        await expect(chat.getByRole('heading', { name: 'Earlier reply 149' })).toBeAttached();
        await expect(chat.getByText('Live reply', { exact: true })).toBeVisible();

        let fragments = 0;
        const stream = setInterval(() => {
            liveSocket?.send(JSON.stringify({
                type: 'output', conversationId: conversation.id, turnId: 'typing', kind: 'text', index: 0,
                data: ` ${++fragments}`,
            }));
        }, 15);
        try {
            await composer.pressSequentially('One more point to check.', { delay: 15 });
            await description.press('Home');
            await description.pressSequentially('Please ', { delay: 15 });
        } finally {
            clearInterval(stream);
        }
        await expect(composer).toHaveValue('One more point to check.');
        await expect(description).toHaveValue('Please Review checklist.');
        await expect(description).toHaveJSProperty('selectionStart', 'Please '.length);
        await expect(chat.getByText(`Live reply ${Array.from({ length: fragments }, (_, index) => index + 1).join(' ')}`, { exact: true })).toBeVisible();
        await description.press('Control+s');
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0].body).toBe('Please Review checklist.');

        await description.press('Home');
        await description.pressSequentially('Final draft. ');
        await page.reload();
        await expect(description).toHaveValue('Final draft. Please Review checklist.');
    } finally {
        await request.delete(path);
    }
});

test('formats a board note in the side panel and saves its Markdown', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, { data: { name: `Note ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = `${boards}/${board.slug}`;
    try {
        const seeded = await request.post(`${path}/flow-nodes`, {
            data: { flowNodes: [{ type: 'note', note: 'Review', spot: { x: 40, y: 80 } }] },
        });
        await expect(seeded).toBeOK();
        const { flowNodes: [note] } = await seeded.json();
        await page.goto(`hybridflow/boards/${board.slug}`);
        const card = page.locator(`[data-flow-node-id="${note.id}"]`);
        await card.click();
        const panel = page.getByTestId('flow-node-panel');
        const toggle = panel.getByRole('button', { name: 'Visual editor' });
        await toggle.click();
        const visual = panel.getByRole('textbox', { name: 'Visual Markdown editor' });
        await visual.press('ControlOrMeta+a');
        await panel.getByRole('button', { name: 'Bold', exact: true }).click();
        await expect(card.locator('strong')).toHaveText('Review');
        await toggle.click();
        await expect(panel.locator('.cm-content')).toContainText('**Review**');
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0].note).toContain('**Review**');
    } finally {
        await request.delete(path);
    }
});

test('opens the task description on the active central stack and saves Markdown edits', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, {
        data: { name: `Task description ${crypto.randomUUID().slice(0, 8)}` },
    });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = `${boards}/${board.slug}`;
    const initial = '# Review checklist';
    const revised = '# Updated checklist\n\n**Verify the changes.**';

    try {
        const seeded = await request.post(`${path}/flow-nodes`, {
            data: { flowNodes: [
                { type: 'human', title: 'Review draft', body: initial, status: 'todo', spot: { x: 40, y: 80 } },
                { type: 'ai', title: 'Write draft', body: '# Completed brief', status: 'done', spot: { x: 40, y: 260 } },
            ] },
        });
        await expect(seeded).toBeOK();
        const { flowNodes: [task] } = await seeded.json();

        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('bar-toggle-center-2').click();
        await openShowSubmenu(page, 'Board');
        await page.getByTestId('layout-cell-hybridflow-ui-board-center-2').click();
        await page.keyboard.press('Escape');
        const first = page.getByTestId('tool-bar-center');
        const second = page.getByTestId('tool-bar-center-2');
        await second.getByRole('tab', { name: 'Board', exact: true }).click();
        const work = second.getByTestId('work-on-task');
        const nodePanel = page.getByTestId('flow-node-panel');
        const openDescription = nodePanel.getByRole('button', { name: 'Open task description' });

        const review = second.getByTestId('flow-node-card').filter({ hasText: 'Review draft' });
        await review.click();
        await review.getByRole('button', { name: 'Work on this task' }).click();
        await expect(work).toBeVisible();
        await openDescription.click();

        const editor = second.getByRole('dialog', { name: 'Task description' });
        const source = editor.locator('.cm-content');
        await expect(editor.getByRole('heading', { name: 'Review checklist' })).toBeVisible();
        await expect(source).toHaveCount(0);
        await expect(work).toBeHidden();

        await second.getByRole('button', { name: 'Show Editor' }).click();
        await expect(source).toBeVisible();
        await expect(editor.getByTestId('split-resize-preview')).toBeVisible();
        await source.fill(revised);
        await expect(editor.getByRole('heading', { name: 'Updated checklist' })).toBeVisible();
        await expect(editor.locator('strong')).toHaveText('Verify the changes.');
        await second.getByRole('button', { name: 'Visual editor' }).click();
        await expect(editor.getByRole('textbox', { name: 'Visual Markdown editor' }).locator('strong'))
            .toHaveText('Verify the changes.');
        await editor.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(work).toBeVisible();
        await expect(nodePanel.getByRole('textbox', { name: 'Task description' })).toHaveValue(revised);
        await expect.poll(async () => {
            const snapshot = await (await request.get(path)).json();
            return snapshot.flowNodes.find((node: { id: string }) => node.id === task.id)?.body;
        }).toBe(revised);

        await first.getByRole('tabpanel', { name: 'Document', exact: true }).click({ position: { x: 4, y: 4 } });
        await openDescription.click();
        const reopened = first.getByRole('dialog', { name: 'Task description' });
        await expect(reopened.getByRole('heading', { name: 'Updated checklist' })).toBeVisible();
        await expect(reopened.locator('.cm-content')).toHaveCount(0);
        await expect(work).toBeVisible();

        await second.getByRole('button', { name: 'Close', exact: true }).click();
        await second.getByTestId('flow-node-card').filter({ hasText: 'Write draft' }).click();
        await expect(reopened).toHaveCount(0);
        await openDescription.click();
        await expect(editor.getByRole('heading', { name: 'Completed brief' })).toBeVisible();
        await expect(second.getByRole('button', { name: 'Show Editor' })).toHaveCount(0);
        await expect(second.getByRole('button', { name: 'Visual editor' })).toHaveCount(0);
    } finally {
        await request.delete(path);
    }
});
