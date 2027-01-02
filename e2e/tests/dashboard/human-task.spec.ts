import { test, expect, resetViewState, workerApi } from '../harness';
import type { Page, Route } from '@playwright/test';

const stamp = { createdAt: '2026-11-14T08:00:00Z', updatedAt: '2026-11-14T08:00:00Z', revision: 1 };

async function serveTask(page: Page, { typed = false, failSave = false, schema, uiSchema }: {
    typed?: boolean; failSave?: boolean; schema?: object; uiSchema?: object;
} = {}) {
    const human = {
        id: 'review', title: 'Review the result', type: 'human', status: 'todo',
        workflow: 'release', body: 'Check {{workflow.message}}.',
        criteria: [{ id: 'checked', text: 'Result checked in {{workflow.name}} ({{workflow.id}})' }],
        outputType: typed ? 'schema-1' : '', onSuccess: { flowNode: 'writer', mode: 'end' },
        spot: { x: 80, y: 80 }, ...stamp,
    };
    const ai = {
        id: 'writer', title: 'Write the conclusion', type: 'ai', status: 'ready', body: 'Use {{input}}.',
        settings: { agent: 'agent-1', effort: 'high', permission: 'bypassPermissions', folder: '/' },
        spot: { x: 440, y: 80 }, ...stamp,
    };
    const board = {
        board: { id: 'human-task', slug: 'human-task', name: 'Human task', archived: false, ...stamp },
        flowNodes: [human, ai], cursor: 0,
        workflows: [{ id: 'release', name: 'Release', values: { message: 'the result' }, ...stamp }],
    };
    const plays: unknown[] = [];
    const savedOutputs: unknown[] = [];
    let pendingSave: Route | null = null;
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        if (path === '/boards/human-task/flow-nodes/review' && route.request().method() === 'PATCH') {
            const patch = route.request().postDataJSON();
            if (patch.status === 'done') {
                if (failSave) return route.fulfill({ status: 500, json: { error: 'Save failed' } });
                pendingSave = route;
                return;
            }
            Object.assign(human, patch);
            human.revision++;
            return route.fulfill({ json: human });
        }
        if (path === '/boards/human-task') return route.fulfill({ json: board });
        if (path === '/boards') return route.fulfill({ json: { boards: [board.board] } });
        if (path === '/changes') return route.abort();
        return route.fulfill({ json: {
            agents: [{ id: 'agent-1', name: 'Writer', harnesses: ['claude'],
                published: { id: 'version-1', number: 1, harnesses: ['claude'], ...stamp }, ...stamp }],
            runners: [],
            schemaValues: typed ? [{ id: 'schema-1', title: 'Answer', uiSchema, value: schema ?? {
                type: 'object', properties: { approved: { type: 'boolean' } }, required: ['approved'],
            } }] : [],
        } });
    });
    await page.route('**/hybridflow-runner/chain-runs/play', async route => {
        savedOutputs.push(structuredClone(human));
        plays.push(route.request().postDataJSON());
        await route.fulfill({ json: { run: null } });
    });
    await page.goto('hybridflow/boards/human-task');
    await page.getByRole('button', { name: 'Work on this task', exact: true }).click();
    await expect(page.getByTestId('work-on-task')).toBeVisible();

    return {
        plays, savedOutputs,
        pending: () => pendingSave !== null,
        save: async () => {
            const route = pendingSave!;
            Object.assign(human, route.request().postDataJSON());
            human.revision++;
            pendingSave = null;
            await route.fulfill({ json: human });
        },
    };
}

test.afterEach(resetViewState);

test('creates a Hybrid task and completes it through the manual handoff', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = `${workerApi()}/hybridflow-runner`;
    const created = await request.post(`${api}/boards`, { data: { name: `Hybrid review ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const boardUrl = `${api}/boards/${board.slug}`;
    const nodesUrl = `${boardUrl}/flow-nodes`;
    try {
        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 120, y: 90 } });
        await page.getByRole('menuitem', { name: 'New Hybrid task' }).click();

        const kind = page.getByRole('img', { name: 'Hybrid AI/Human task' });
        const card = page.getByTestId('flow-node-card').filter({ has: kind });
        const glyph = kind.locator(':scope > span');
        await expect(glyph).toHaveCSS('width', await kind.evaluate(el => getComputedStyle(el).fontSize));
        await expect(glyph.locator('.anticon-user')).toHaveCSS('clip-path', 'inset(0px 50% 0px 0px)');
        await expect(glyph.locator('.anticon-robot')).toHaveCSS('clip-path', 'inset(0px 0px 0px 50%)');
        // The editor focuses the title when it mounts, which would dismiss the icon's tooltip.
        await expect(page.getByRole('textbox', { name: 'Flow node title', exact: true })).toBeFocused();
        await kind.focus();
        await expect(page.getByRole('tooltip').getByText('Hybrid AI/Human task', { exact: true })).toBeVisible();
        await expect(card.getByTestId('play-flow-node')).toHaveCount(0);
        await expect(card.getByRole('button', { name: 'Work on this task' })).toHaveCount(0);
        const id = await card.getAttribute('data-flow-node-id');
        const taskUrl = `${nodesUrl}/${id}`;
        const readTask = async () => (await request.get(taskUrl)).json();
        const assignee = page.getByRole('textbox', { name: 'Assignee' });
        await assignee.fill('Review lead');
        await assignee.press('Enter');
        await expect.poll(readTask).toMatchObject({ type: 'hybrid', assignee: 'Review lead' });

        const wired = await request.post(nodesUrl, { data: { flowNodes: [
            { type: 'start', status: 'ready', onSuccess: { flowNode: id } },
            { type: 'human', title: 'Publish the review', status: 'ready', spot: { x: 410, y: 120 } },
        ] } });
        await expect(wired).toBeOK();
        const { flowNodes: [start, next] } = await wired.json();
        await expect(await request.patch(taskUrl, { data: {
            title: 'Review with an agent', body: 'Check the proposed result.',
            onSuccess: { flowNode: next.id },
        } })).toBeOK();
        const played = await request.post(`${api}/chain-runs/play`, { data: {
            path: board.slug, flowNodeId: start.id, name: 'Review',
        } });
        await expect(played).toBeOK();
        await expect.poll(readTask).toMatchObject({ type: 'hybrid', status: 'todo' });

        await page.reload();
        await expect(card.getByText('Review lead')).toBeVisible();
        await card.getByRole('button', { name: 'Work on this task' }).click();
        const work = page.getByTestId('work-on-task');
        await expect(work.getByText('Check the proposed result.')).toBeVisible();
        await work.getByRole('textbox', { name: 'Output', exact: true }).fill('Approved');
        await work.getByRole('button', { name: 'Submit', exact: true }).click();
        await expect.poll(readTask).toMatchObject({ type: 'hybrid', status: 'done', output: 'Approved' });
        await expect.poll(async () => (await (await request.get(`${nodesUrl}/${next.id}`)).json()).status).toBe('todo');

        const archive = await request.get(`${boardUrl}/clipboard`);
        await expect(archive).toBeOK();
        expect((await archive.json()).flowNodes).toContainEqual(expect.objectContaining({
            id, type: 'hybrid', assignee: 'Review lead',
        }));
    } finally {
        await request.delete(boardUrl);
    }
});

test('edits and clears the assignee displayed on a Human task card', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const created = await request.post(boards, { data: { name: `Assignee ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const boardUrl = `${boards}/${board.slug}`;
    try {
        const seeded = await request.post(`${boardUrl}/flow-nodes`, { data: {
            flowNodes: [{ type: 'human', title: 'Review the proposal', spot: { x: 80, y: 80 } }],
        } });
        await expect(seeded).toBeOK();
        const { flowNodes: [task] } = await seeded.json();
        const taskUrl = `${boardUrl}/flow-nodes/${task.id}`;
        const storedAssignee = async () => (await (await request.get(taskUrl)).json()).assignee;

        await page.goto(`hybridflow/boards/${board.slug}`);
        const card = page.getByTestId('flow-node-card').filter({ hasText: task.title });
        const chip = card.getByTestId('flow-node-card-chip');
        await expect(card).toBeVisible();
        await expect(chip).toHaveCount(0);
        await card.click();
        const input = page.getByRole('textbox', { name: 'Assignee' });
        await expect(input).toHaveValue('');
        await expect(input).toHaveCSS('height', '23px');

        const assignee = 'Équipe de validation';
        await input.fill(`  ${assignee}  `);
        await input.press('Enter');
        await expect(chip).toHaveText(assignee);
        await expect.poll(storedAssignee).toBe(assignee);
        const clipboard = await request.get(`${boardUrl}/clipboard`);
        await expect(clipboard).toBeOK();
        expect((await clipboard.json()).flowNodes[0].assignee).toBe(assignee);

        await page.reload();
        await expect(chip).toHaveText(assignee);
        await card.click();
        await expect(input).toHaveValue(assignee);
        await input.clear();
        await input.press('Tab');
        await expect(chip).toHaveCount(0);
        await expect.poll(storedAssignee).toBeUndefined();
    } finally {
        await request.delete(boardUrl);
    }
});

test('human task zoom follows the top panel and starts its successor after saving', async ({ page }) => {
    const task = await serveTask(page);
    const panel = page.getByTestId('work-on-task');
    const strip = page.getByTestId('tool-bar-center').locator(':scope > .ant-tabs > .ant-tabs-nav');
    const zoom = strip.getByRole('button', { name: 'Zoom', exact: true });
    const output = panel.getByRole('textbox', { name: 'Output', exact: true });
    const instructions = panel.locator('p').filter({ hasText: 'Check the result.' });
    const submit = panel.getByRole('button', { name: 'Submit', exact: true });
    await expect(instructions).toHaveText('Check the result.');
    await expect(panel.getByTestId('work-on-task-criteria')).toHaveText('Result checked in Release (release)');
    await expect(strip.getByTestId('board-filter')).toHaveCount(0);
    await expect(zoom).toHaveCount(1);
    const initialText = (await instructions.boundingBox())!;
    const initialOutput = (await output.boundingBox())!;
    const initialSubmit = (await submit.boundingBox())!;

    await zoom.click();
    await page.getByRole('menuitem', { name: '150%', exact: true }).click();
    await expect(panel.getByTestId('work-on-task-content')).toHaveCSS('zoom', '1.5');
    expect((await instructions.boundingBox())!.height / initialText.height).toBeCloseTo(1.5, 1);
    expect((await output.boundingBox())!.height / initialOutput.height).toBeCloseTo(1.5, 1);
    expect((await submit.boundingBox())!.height).toBeCloseTo(initialSubmit.height, 1);
    await output.fill('Approved');

    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.locator('.ant-dropdown-menu:visible').first().getByText('File optimizations…', { exact: true }).click();
    const overlay = page.getByTestId('central-panel-file-optimizations');
    await expect(overlay).toBeVisible();
    await expect(zoom).toHaveCount(0);
    await expect(panel).toBeHidden();
    await overlay.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toBeVisible();
    await expect(zoom).toHaveAttribute('aria-description', '150%');
    await expect(output).toHaveValue('Approved');
    await zoom.dblclick();
    await expect(panel.getByTestId('work-on-task-content')).toHaveCSS('zoom', '1');

    await submit.click();
    await expect.poll(task.pending).toBe(true);
    expect(task.plays).toEqual([]);
    await expect(panel).toBeVisible();
    await task.save();
    await expect.poll(() => task.plays).toEqual([
        { path: 'human-task', flowNodeId: 'writer', name: expect.stringMatching(/^Started /), afterPredecessor: true },
    ]);
    expect(task.savedOutputs).toEqual([expect.objectContaining({ status: 'done', output: 'Approved' })]);
    await expect(panel).toHaveCount(0);
    await expect(strip.getByTestId('board-filter')).toBeVisible();
});

test('a failed human submission keeps the form and draft available', async ({ page }) => {
    const task = await serveTask(page, { failSave: true });
    const panel = page.getByTestId('work-on-task');
    await panel.getByRole('textbox', { name: 'Output', exact: true }).fill('Keep this draft');
    await panel.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('The task could not be saved');
    await expect(panel.getByRole('textbox', { name: 'Output', exact: true })).toHaveValue('Keep this draft');
    expect(task.plays).toEqual([]);
});

test('human JSON output zooms and validates before starting the next task', async ({ page }) => {
    const task = await serveTask(page, { typed: true });
    const panel = page.getByTestId('work-on-task');
    const output = panel.getByTestId('work-on-task-output').locator('.cm-content');
    await panel.getByRole('button', { name: 'JSON', exact: true }).click();
    const strip = page.getByTestId('tool-bar-center').locator(':scope > .ant-tabs > .ant-tabs-nav');
    await output.fill('{"approved": false}');
    const initial = (await output.locator('.cm-line').first().boundingBox())!;
    await strip.getByRole('button', { name: 'Zoom', exact: true }).click();
    await page.getByRole('menuitem', { name: '150%', exact: true }).click();
    expect((await output.locator('.cm-line').first().boundingBox())!.height / initial.height).toBeCloseTo(1.5, 1);

    await output.fill('{"approved": "yes"}');
    await panel.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(panel.getByRole('alert')).toBeVisible();
    expect(task.pending()).toBe(false);
    expect(task.plays).toEqual([]);

    await output.fill('{"approved": true}');
    await panel.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(task.pending).toBe(true);
    await task.save();
    await expect.poll(() => task.plays.length).toBe(1);
    expect(task.savedOutputs).toEqual([expect.objectContaining({ status: 'done', output: { approved: true } })]);
});

test('a reviewer can request changes, fix a missing name and read the result entirely in the form', async ({ page }) => {
    const task = await serveTask(page, { typed: true, schema: {
        type: 'object', required: ['decision'], properties: {
            decision: { title: 'Decision', oneOf: [
                { const: 'ok', title: 'Approve' }, { const: 'revise', title: 'Request changes' },
            ] },
            reviewers: { title: 'People to notify', items: { $ref: '#/$defs/person' } },
        },
        $defs: { person: { title: 'Reviewer', type: 'object', required: ['name'], properties: { name: { type: 'string', title: 'Reviewer name' } } } },
    }, uiSchema: {
        'ui:order': ['reviewers', 'decision'],
        decision: { 'ui:title': 'Review decision' },
        reviewers: { 'ui:title': 'Recipients', items: { name: { 'ui:widget': 'textarea' } } },
    } });
    const work = page.getByTestId('work-on-task');
    const submit = work.getByRole('button', { name: 'Submit', exact: true });
    await expect(work.getByRole('button', { name: 'Form', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await submit.click();
    await expect(work.getByText('Complete “Review decision”.')).toBeVisible();
    expect(task.pending()).toBe(false);
    await work.getByRole('combobox', { name: /Review decision/ }).click();
    await page.locator('.ant-select-dropdown:visible').getByText('Request changes', { exact: true }).click();
    await work.getByRole('button', { name: 'Add Reviewer' }).click();
    await submit.click();
    await expect(work.getByText('Complete “Reviewer name”.')).toBeVisible();
    await work.getByRole('textbox', { name: /Reviewer name/ }).fill('Sam');
    await submit.click();
    await expect.poll(task.pending).toBe(true);
    await task.save();
    await expect.poll(() => task.plays.length).toBe(1);
    expect(task.savedOutputs).toEqual([expect.objectContaining({ output: { decision: 'revise', reviewers: [{ name: 'Sam' }] } })]);

    await page.locator('[data-flow-node-id="review"]').click();
    const panel = page.getByTestId('flow-node-panel');
    await panel.getByRole('tab', { name: 'Result', exact: true }).click();
    const result = panel.getByTestId('flow-node-result');
    await expect(result.getByText('Request changes', { exact: true })).toBeVisible();
    await expect(result.getByText('Sam', { exact: true })).toBeVisible();
    await expect(result.locator('dt')).toHaveText(['Recipients', 'Reviewer name', 'Review decision']);
    await expect(result.getByRole('textbox')).toHaveCount(0);
    await result.getByRole('button', { name: 'JSON', exact: true }).click();
    await expect(result.locator('.cm-content')).toHaveAttribute('contenteditable', 'false');
});
