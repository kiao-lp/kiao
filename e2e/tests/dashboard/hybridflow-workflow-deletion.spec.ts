import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

for (const { from, deleteFolder } of [
    { from: 'the workflow panel', deleteFolder: false },
    { from: 'the board menu', deleteFolder: true },
    { from: 'the last flow node', deleteFolder: true },
]) {
    test(`offers to ${deleteFolder ? 'delete' : 'keep'} the folder after deleting a workflow from ${from}`, async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const suffix = crypto.randomUUID().slice(0, 8);
        const folder = `workflow folder ${suffix}`;
        const nested = `${folder}/.settings/nested.md`;
        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const post = async (path: string, data: Record<string, unknown>) => {
            const response = await request.post(path, { data });
            expect(response.ok(), await response.text()).toBe(true);
            return response.json();
        };
        const { board } = await post(boards, { name: `Workflow deletion ${suffix}` });
        const path = `${boards}/${board.slug}`;
        const lastNode = from === 'the last flow node';
        try {
            const seeded = await request.put(`${workerApi()}/update?path=${encodeURIComponent(nested)}`, {
                multipart: { file: { name: 'nested.md', mimeType: 'text/markdown', buffer: Buffer.from('Nested file') } },
            });
            expect(seeded.ok(), await seeded.text()).toBe(true);
            const dynamic = from === 'the board menu';
            const workflow = await post(`${path}/workflows`, {
                name: dynamic ? '{{workflow.releaseName}}' : 'Release',
                workflowFolder: dynamic ? '{{workflow.destination}}' : `/${folder}`,
            });
            if (dynamic) {
                expect(workflow.workflowFolder).toBe('{{workflow.destination}}');
                const values = await request.patch(`${path}/workflows/${workflow.id}`, {
                    data: { setValues: { releaseName: 'Release', destination: folder } },
                });
                expect(values.ok(), await values.text()).toBe(true);
            }
            await post(`${path}/flow-nodes`, { flowNodes: [{
                type: 'human', title: 'Review', workflow: workflow.id, spot: { x: 80, y: 80 },
            }] });

            await page.goto(`hybridflow/boards/${board.slug}`);
            const rectangle = page.getByTestId('content-workflow');
            const card = page.getByTestId('flow-node-card');
            const position = { x: 20, y: 12 };
            if (lastNode) {
                await card.press('Delete');
            } else if (from === 'the board menu') {
                await rectangle.click({ button: 'right', position });
                await page.getByRole('menuitem', { name: 'Delete workflow' }).click();
            } else {
                await rectangle.click({ position });
                await page.getByTestId('delete-workflow').click();
            }

            const folderDialog = page.getByRole('dialog', { name: 'Delete the workflow folder?' });
            const firstDialog = page.getByRole('dialog', {
                name: lastNode ? 'Remove “Review”?' : 'Delete the workflow “Release”?',
            });
            await expect(firstDialog).toBeVisible();
            await expect(folderDialog).toBeHidden();
            await firstDialog.getByRole('button', { name: lastNode ? 'Delete' : 'Delete workflow', exact: true }).click();

            await expect(folderDialog).toContainText(`/${folder}`);
            const stored = await (await request.get(path)).json();
            expect(stored.workflows).toEqual([]);
            expect(stored.flowNodes.map((node: { workflow?: string }) => node.workflow ?? '')).toEqual(lastNode ? [] : ['']);
            expect((await request.get(fileUrl(nested))).ok()).toBe(true);
            await folderDialog.getByRole('button', { name: deleteFolder ? 'Delete folder' : 'Keep folder' }).click();
            await expect(folderDialog).toBeHidden();

            const metadata = await request.get(`${workerApi()}/info?path=${encodeURIComponent(folder)}`);
            expect(metadata.ok()).toBe(true);
            expect(await metadata.json()).toEqual(deleteFolder ? null : expect.objectContaining({ isDirectory: true }));
            expect((await request.get(fileUrl(nested))).ok()).toBe(!deleteFolder);
        } finally {
            await request.delete(path);
            await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(folder)}`);
        }
    });
}
