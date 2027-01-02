import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('creates an End event and saves whether it deletes the workflow folder', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = `${workerApi()}/hybridflow-runner`;
    const boardFolder = `end-event-${crypto.randomUUID()}`;
    const workflowFolder = `/${boardFolder}/review`;
    const created = await request.post(`${api}/boards`, {
        data: { name: boardFolder, boardFolder: `/${boardFolder}`, files: ['/welcome.md'] },
    });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const boardUrl = `${api}/boards/${board.slug}`;
    const boardPage = `hybridflow/boards/${board.slug}`;

    try {
        await page.goto(boardPage);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 235, y: 90 } });
        await page.getByRole('menuitem', { name: 'New End', exact: true }).click();
        const endSymbol = page.getByRole('img', { name: 'End event', exact: true });
        const end = page.getByTestId('flow-node-card').filter({ has: endSymbol });
        const cleanup = page.getByTestId('flow-node-panel').getByRole('checkbox', { name: 'Delete workflow folder', exact: true });
        await expect(end).toHaveAttribute('data-shape', 'circle');
        await expect(endSymbol).toBeEmpty();
        await expect(endSymbol).toHaveCSS('border-radius', '50%');
        await expect(endSymbol).toHaveCSS('border-top-style', 'solid');
        await expect(endSymbol).toHaveCSS('border-top-width', '4px');
        await expect(end.getByTestId('flow-node-card-chain')).toHaveCount(0);
        await expect(cleanup).not.toBeChecked();
        const endId = await end.getAttribute('data-flow-node-id');
        const endUrl = `${boardUrl}/flow-nodes/${endId}`;

        const grouped = await request.post(`${boardUrl}/workflows`, { data: {
            name: 'Review', flowNodes: [endId], workflowFolder: '{{boardFolder}}/review', files: ['/welcome.md'],
        } });
        await expect(grouped).toBeOK();
        const workflow = await grouped.json();
        const wired = await request.post(`${boardUrl}/flow-nodes`, { data: { flowNodes: [
            { type: 'start', workflow: workflow.id, onSuccess: { flowNode: endId } },
        ] } });
        await expect(wired).toBeOK();
        const { flowNodes: [start] } = await wired.json();
        const play = async () => {
            await expect(await request.post(`${api}/chain-runs/play`, {
                data: { path: board.slug, flowNodeId: start.id, name: 'Review' },
            })).toBeOK();
        };
        const workflowCopy = fileUrl(`${workflowFolder}/welcome.md`);
        const readEnd = async () => (await request.get(endUrl)).json();

        await play();
        await expect.poll(readEnd).toMatchObject({ type: 'end', status: 'done' });
        await expect(await request.get(workflowCopy)).toBeOK();

        await page.goto(`${boardPage}/flow-nodes/${endId}`);
        await cleanup.check();
        await expect.poll(readEnd).toMatchObject({ deleteWorkflowFolder: true });
        await page.reload();
        await expect(cleanup).toBeChecked();

        await play();
        await expect.poll(async () => (await request.get(workflowCopy)).status()).toBe(404);
        await expect.poll(readEnd).toMatchObject({ status: 'done' });
        await expect(await request.get(fileUrl(`/${boardFolder}/welcome.md`))).toBeOK();
    } finally {
        await request.delete(boardUrl);
        await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(boardFolder)}`);
    }
});
