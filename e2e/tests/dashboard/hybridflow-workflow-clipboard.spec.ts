import { test, expect, workerApi } from '../harness';

test('copies a workflow as JSON and pastes an independent workflow on the same board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(path, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const { board } = await post(boards, { name: `Workflow clipboard ${crypto.randomUUID().slice(0, 8)}` });
    const path = `${boards}/${board.slug}`;
    try {
        const workflow = await post(`${path}/workflows`, { name: 'Release checks' });
        const values = { phase: { note: 'Approved', steps: [false, null] }, retries: 2 };
        const files = ['/welcome.md', '/folder-a'];
        const workflowFolder = '/release';
        const updated = await request.patch(`${path}/workflows/${workflow.id}`, {
            data: { setValues: values, workflowFolder, files },
        });
        expect(updated.ok(), await updated.text()).toBe(true);
        const planId = crypto.randomUUID(), reviewId = crypto.randomUUID(), archivedId = crypto.randomUUID();
        await post(`${path}/flow-nodes`, { flowNodes: [
            { id: planId, title: 'Plan', type: 'human', body: 'Plan the release.', chat: 'source-chat',
                workflow: workflow.id, spot: { x: 80, y: 80 }, onSuccess: { flowNode: reviewId } },
            { id: reviewId, title: 'Review', type: 'human', workflow: workflow.id, spot: { x: 410, y: 140 } },
            { id: archivedId, title: 'Example', type: 'value', value: null, archived: true,
                workflow: workflow.id, spot: { x: 410, y: 300 } },
        ] });

        await page.goto(`hybridflow/boards/${board.slug}`);
        const rectangle = page.getByTestId('content-workflow');
        const opening = { button: 'right' as const, position: { x: 20, y: 12 }, timeout: 10000 };
        await rectangle.click(opening);
        await page.getByRole('menuitem', { name: 'Copy workflow as JSON' }).click();
        await expect(page.getByText('“Release checks” copied as JSON.')).toBeVisible();
        const text = await page.evaluate(() => navigator.clipboard.readText());
        const clipboard = JSON.parse(text);
        expect(clipboard).toMatchObject({
            kind: 'kiao-workflow', version: 1, workflow: { name: 'Release checks', values, workflowFolder, files },
            flowNodes: expect.arrayContaining([
                expect.objectContaining({ id: planId, title: 'Plan', type: 'human', body: 'Plan the release.',
                    spot: { x: 80, y: 80 }, onSuccess: { flowNode: reviewId, mode: 'end' } }),
                expect.objectContaining({ id: reviewId, title: 'Review' }),
            ]),
        });
        expect(clipboard.flowNodes).toHaveLength(2);

        await rectangle.click(opening);
        const viaDashboard = page.waitForResponse(response =>
            response.request().method() === 'POST' && response.url().endsWith('/workflows/clipboard'));
        await page.getByRole('menuitem', { name: 'Paste here' }).click();
        const response = await viaDashboard;
        expect(response.ok(), await response.text()).toBe(true);
        const pasted = await response.json();
        expect(pasted.flowNodes).toHaveLength(2);
        const plan = pasted.flowNodes.find((node: { title: string }) => node.title === 'Plan');
        const review = pasted.flowNodes.find((node: { title: string }) => node.title === 'Review');
        expect(pasted.workflow.id).not.toBe(workflow.id);
        expect(pasted.workflow).toMatchObject({ values, workflowFolder, files });
        expect(plan.id).not.toBe(planId);
        expect(review.id).not.toBe(reviewId);
        expect(plan).toMatchObject({ workflow: pasted.workflow.id, onSuccess: { flowNode: review.id } });
        expect(plan.chat).toBeUndefined();
        expect(plan.spot.y).toBeGreaterThan(140);
        expect(review.spot.y - plan.spot.y).toBe(60);
        expect(review.spot.x - plan.spot.x).toBe(330);
        await expect(page.getByTestId('content-workflow')).toHaveCount(2);
        const stored = await (await request.get(path)).json();
        expect(stored.workflows).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: pasted.workflow.id, values, workflowFolder, files }),
            expect.objectContaining({ id: workflow.id, values, workflowFolder, files }),
        ]));
        expect(stored.flowNodes.find((node: { id: string }) => node.id === planId)).toMatchObject({
            workflow: workflow.id, chat: 'source-chat', onSuccess: { flowNode: reviewId },
        });
    } finally {
        await request.delete(path);
    }
});

test('instantiates a workflow and its cards together from one confirmation', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

    const boards = workerApi() + '/hybridflow-runner/boards';
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(path, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const { board } = await post(boards, { name: 'Workflow instantiation ' + crypto.randomUUID().slice(0, 8) });
    const path = boards + '/' + board.slug;
    const snapshot = async () => (await request.get(path)).json();
    const fence = '`'.repeat(3);
    const template = (root: string, enabled: string, fallback: string) => [
        '## Root', '', '### textTemplate', '', fence + 'text', root, fence, '',
        '## Details', '', '### textTemplate', '', fence + 'text', enabled, fence, '',
        '### defaultText', '', fence + 'text', fallback, fence, '',
    ].join('\n');

    try {
        const workflow = await post(path + '/workflows', { name: 'Checks for ${project}' });
        const values = { saved: '${runtime}' };
        const updated = await request.patch(path + '/workflows/' + workflow.id, {
            data: { setValues: values, workflowFolder: '/${project}', files: ['/${project}/plan.md'] },
        });
        expect(updated.ok(), await updated.text()).toBe(true);

        const planId = crypto.randomUUID(), reviewId = crypto.randomUUID();
        await post(path + '/flow-nodes', { flowNodes: [
            {
                id: planId, title: 'Plan ${project}', type: 'ai', workflow: workflow.id, status: 'draft',
                multiPartTemplate: true, spot: { x: 80, y: 80 }, onSuccess: { flowNode: reviewId },
                body: template('Plan ${project:text}. ${details}', 'Include ${project} tests.', 'Use the short plan.'),
                criteria: [{ text: 'Cover ${project}.' }],
            },
            {
                id: reviewId, title: 'Review ${project} · ${brief:file.name}', type: 'human', workflow: workflow.id,
                multiPartTemplate: true, spot: { x: 410, y: 140 },
                body: template('Review ${project} using ${brief:file} and keep \\${project} literal. ${details}',
                    'Include a long review.', 'Use the short review.'),
            },
        ] });

        await page.goto('hybridflow/boards/' + board.slug);
        const rectangle = page.getByTestId('content-workflow');
        const opening = { button: 'right' as const, position: { x: 20, y: 12 } };
        await rectangle.click(opening);
        await page.getByRole('menuitem', { name: 'Copy workflow as JSON' }).click();
        await expect(page.getByText('“Checks for ${project}” copied as JSON.')).toBeVisible();

        const form = page.getByRole('dialog', { name: 'Instantiate workflow' });
        const open = async () => {
            await rectangle.click(opening);
            await page.getByRole('menuitem', { name: 'Instantiate here' }).click();
            await expect(form).toHaveCount(1);
        };
        await open();
        const confirm = form.getByRole('button', { name: 'Instantiate', exact: true });
        await expect(form.getByRole('textbox')).toHaveCount(2);
        await form.getByPlaceholder('Type something...').fill('release');
        const brief = form.getByRole('textbox', { name: 'brief file' });
        await expect(brief).toHaveValue('');
        await brief.fill('/docs/plan.md');
        const preview = form.getByTestId('template-preview');
        await expect(preview.getByRole('heading', { name: 'Review release · plan.md' })).toBeVisible();

        const planOptions = form.getByRole('group', { name: 'Plan release · Description' });
        const reviewOptions = form.getByRole('group', { name: 'Review release · plan.md · Description' });
        await planOptions.getByRole('checkbox', { name: 'details' }).check();
        await expect(reviewOptions.getByRole('checkbox', { name: 'details' })).not.toBeChecked();

        await expect(preview.getByRole('heading', { name: 'Checks for release' })).toBeVisible();
        await expect(preview).toContainText('Include release tests.');
        await expect(preview).toContainText('Review release using /docs/plan.md and keep ${project} literal. Use the short review.');
        await form.getByRole('button', { name: 'Cancel' }).click();
        await expect(form).toHaveCount(0);
        const afterCancel = await snapshot();
        expect(afterCancel.workflows.map(({ id }: { id: string }) => id)).toEqual([workflow.id]);
        expect(afterCancel.flowNodes.map(({ id }: { id: string }) => id).sort()).toEqual([planId, reviewId].sort());

        await open();
        await expect(planOptions.getByRole('checkbox', { name: 'details' })).not.toBeChecked();
        await planOptions.getByRole('checkbox', { name: 'details' }).check();
        await brief.fill('/docs/final-plan.md');
        await expect(preview.getByRole('heading', { name: 'Review release · final-plan.md' })).toBeVisible();
        const posted = page.waitForResponse(response =>
            response.request().method() === 'POST' && response.url().endsWith('/workflows/clipboard'));
        await confirm.click();
        const response = await posted;
        expect(response.ok(), await response.text()).toBe(true);
        await expect(form).toHaveCount(0);
        await expect(rectangle).toHaveCount(2);
        const stored = await snapshot();
        expect(stored.workflows).toHaveLength(2);
        expect(stored.flowNodes).toHaveLength(4);
        const copy = stored.workflows.find(({ id }: { id: string }) => id !== workflow.id);
        expect(copy).toMatchObject({
            name: 'Checks for release', values, workflowFolder: '/release', files: ['/release/plan.md'],
        });
        const copied = stored.flowNodes.filter((node: { workflow: string }) => node.workflow === copy.id);
        const plan = copied.find((node: { type: string }) => node.type === 'ai');
        const review = copied.find((node: { type: string }) => node.type === 'human');
        expect(plan.id).not.toBe(planId);
        expect(review.id).not.toBe(reviewId);
        expect(plan).toMatchObject({
            title: 'Plan release', status: 'ready', body: 'Plan release. Include release tests.',
            criteria: [{ id: expect.any(String), text: 'Cover release.' }],
            onSuccess: { flowNode: review.id },
        });
        expect(stored.flowNodes.find((node: { id: string }) => node.id === planId)).toMatchObject({ status: 'draft' });
        expect(review).toMatchObject({
            title: 'Review release · final-plan.md',
            body: 'Review release using /docs/final-plan.md and keep ${project} literal. Use the short review.',
        });
        expect(plan.multiPartTemplate).toBeUndefined();
        expect(review.multiPartTemplate).toBeUndefined();
        await expect(page.getByTestId('flow-node-card').filter({ hasText: 'Plan release' }))
            .toHaveAttribute('data-status', 'ready');
    } finally {
        await request.delete(path);
    }
});
