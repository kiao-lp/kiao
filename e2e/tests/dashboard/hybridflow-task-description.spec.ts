import type { Route } from '@playwright/test';
import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';
import { openShowSubmenu } from './layout-menu';

test.afterEach(async ({ page }) => {
    if (!page.isClosed()) await flushViewState(page);
    await resetViewState();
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
            await page.goto(`tasks/${task.id}?board=${board.id}`);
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

        await page.goto(`boards/${board.slug}`);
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
    } finally {
        await request.delete(path);
    }
});
