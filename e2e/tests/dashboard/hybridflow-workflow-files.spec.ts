import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('configures workflow files in Dashboard and copies them before starting the next task', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const suffix = crypto.randomUUID().slice(0, 8);
    const source = `workflow-input-${suffix}`;
    const output = `workflow-output-${suffix}`;
    const issueId = 'KIAO-42';
    const folder = `/${output}/${issueId}`;
    const folderExpression = '{{boardFolder}}/{{context.issueId}}';
    const hiddenFile = '.settings/.seed';
    const inputName = `${'workflowinput'.repeat(12)}.md`;
    const inputPath = `${source}/${inputName}`;
    const seeded = await request.put(`${workerApi()}/update?path=${encodeURIComponent(`${source}/${hiddenFile}`)}`, {
        multipart: { file: { name: '.seed', mimeType: 'text/plain', buffer: Buffer.from('Hidden input') } },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const input = await request.put(`${workerApi()}/update?path=${encodeURIComponent(inputPath)}`, {
        multipart: { file: { name: inputName, mimeType: 'text/markdown', buffer: Buffer.from('Workflow input') } },
    });
    expect(input.ok(), await input.text()).toBe(true);

    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(path, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const { board } = await post(boards, { name: `Workflow files ${suffix}` });
    const path = `${boards}/${board.slug}`;
    try {
        const workflow = await post(`${path}/workflows`, { name: 'Review' });
        const values = await request.patch(`${path}/workflows/${workflow.id}`, { data: { setValues: { inherited: '{{board.issueId}}' } } });
        expect(values.ok(), await values.text()).toBe(true);
        const startId = crypto.randomUUID();
        const reviewId = crypto.randomUUID();
        await post(`${path}/flow-nodes`, { flowNodes: [
            { id: startId, type: 'start', workflow: workflow.id, spot: { x: 80, y: 80 },
                onSuccess: { flowNode: reviewId } },
            { id: reviewId, type: 'human', title: 'Review inputs', status: 'ready', workflow: workflow.id,
                spot: { x: 240, y: 80 }, body: `{{workflow.inherited}}. Open [the copy]({{workflowFolder}}/${inputName}).` },
        ] });

        await page.goto(`hybridflow/boards/${board.slug}`);
        await expect(page.getByTestId('content-workflow')).toBeVisible();
        const treeTab = page.getByTestId('tool-bar-left').getByRole('tab', { name: 'File tree', exact: true });
        const leftToggle = page.getByTestId('bar-toggle-left');
        if (await leftToggle.getAttribute('aria-pressed') === 'false') await leftToggle.click();
        await treeTab.click();
        const treeRow = (path: string) => page.getByTestId('nav-tree').locator(`[data-row-path="${path}"]`);
        const back = page.getByRole('button', { name: 'Back to boards' });
        const settings = page.getByRole('button', { name: 'Board settings', exact: true });
        const backBox = (await back.boundingBox())!;
        expect((await settings.boundingBox())!.x).toBeGreaterThan(backBox.x);
        await settings.hover();
        await expect(page.getByRole('tooltip').locator('strong')).toHaveText(['Board settings']);
        await settings.click();
        const boardPanel = page.getByTestId('board-settings-panel');
        await expect(page.getByTestId('tool-bar-right').getByRole('tab', { name: 'Board settings' })).toBeVisible();
        const boardFolder = boardPanel.getByRole('textbox', { name: 'Folder' });
        await boardFolder.fill(`/${output}`);
        await boardFolder.press('Enter');
        const editor = boardPanel.getByRole('textbox', { name: 'Board values (JSON)' });
        await editor.fill(JSON.stringify({ issueId }));
        await treeRow(source).dragTo(boardPanel.getByRole('region', { name: 'Files' }));
        await expect.poll(async () => (await (await request.get(path)).json()).board.values?.issueId).toBe(issueId);
        const openWorkflow = () => page.getByTestId('content-workflow').click({ position: { x: 20, y: 12 } });
        await openWorkflow();
        const panel = page.getByTestId('workflow-panel');
        const folderInput = panel.getByRole('textbox', { name: 'Folder' });
        const files = panel.getByRole('region', { name: 'Files', exact: true });
        const start = page.locator(`[data-flow-node-id="${startId}"]`);

        await treeRow('folder-a').dragTo(folderInput);
        await expect(folderInput).toHaveValue('/folder-a');
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect(start.getByTestId('play-flow-node')).toBeVisible();
        await folderInput.fill(folderExpression);
        await folderInput.press('Enter');
        await expect(folderInput).toHaveValue(folderExpression);

        await treeRow(source).dragTo(files);
        await expect(files.getByRole('listitem')).toHaveText([source]);
        await page.getByTestId(`nav-toggle-${source}`).click();
        await treeRow(inputPath).dragTo(files);
        await expect(files.getByRole('listitem')).toHaveText([source, inputName]);
        await files.getByRole('button', { name: `Remove /${inputPath}`, exact: true }).click();
        await expect(files.getByRole('listitem')).toHaveText([source]);
        await treeRow(inputPath).dragTo(files);
        await expect(files.getByRole('listitem')).toHaveCount(2);

        await page.reload();
        await openWorkflow();
        await expect(folderInput).toHaveValue(folderExpression);
        await expect(files.getByRole('listitem')).toHaveText([source, inputName]);
        const inputLabel = files.getByText(inputName, { exact: true });
        await inputLabel.focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'File path' })).toContainText(`/${inputPath}`);
        await inputLabel.blur();
        expect(await inputLabel.evaluate(label => {
            const text = document.createRange();
            text.selectNodeContents(label);
            return text.getClientRects().length;
        })).toBeGreaterThan(1);
        await expect.poll(() => panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        const fileList = files.getByRole('list');
        await expect.poll(() => fileList.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        await expect(panel.getByRole('alert')).toHaveCount(0);
        const filesHeight = (await files.boundingBox())!.height;
        const valuesHeight = (await panel.getByRole('region', { name: 'Values', exact: true }).boundingBox())!.height;
        expect(filesHeight / (filesHeight + valuesHeight)).toBeCloseTo(0.3, 2);

        await start.getByTestId('play-flow-node').click();
        await page.getByRole('dialog', { name: 'Start a chain run' }).getByRole('button', { name: 'Start', exact: true }).click();
        const review = page.locator(`[data-flow-node-id="${reviewId}"]`);
        await expect(review).toHaveAttribute('data-status', 'todo');
        const boardCopy = await request.get(fileUrl(`/${output}/${source}/${hiddenFile}`));
        expect(await boardCopy.text()).toBe('Hidden input');
        const hiddenCopy = await request.get(fileUrl(`${folder}/${source}/${hiddenFile}`));
        expect(hiddenCopy.ok()).toBe(true);
        expect(await hiddenCopy.text()).toBe('Hidden input');
        const copy = await request.get(fileUrl(`${folder}/${inputName}`));
        expect(copy.ok()).toBe(true);
        expect(await copy.text()).toBe('Workflow input');

        await review.click();
        await page.getByRole('button', { name: 'Work on this task', exact: true }).click();
        await expect(page.getByTestId('work-on-task')).toContainText(issueId);
        const link = page.getByTestId('work-on-task').getByRole('link', { name: 'the copy' });
        await expect(link).toHaveAttribute('href', `/dashboard${folder}/${inputName}`);
    } finally {
        await request.delete(path);
        for (const path of [source, output]) {
            await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(path)}`);
        }
    }
});
