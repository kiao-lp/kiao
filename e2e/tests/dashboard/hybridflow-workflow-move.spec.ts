import { test, expect, workerApi } from '../harness';

test('moves a workflow and its existing flow nodes from the workflow context menu', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');

    const suffix = crypto.randomUUID().slice(0, 8);
    const api = `${workerApi()}/hybridflow-runner`;
    const post = async (path: string, data: Record<string, unknown>) => {
        const response = await request.post(`${api}${path}`, { data });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
    };
    const folder = await post('/folders/boards', { name: `Projects ${suffix}` });
    const { board: source } = await post('/boards', { name: `Source ${suffix}` });
    const { board: destination } = await post('/boards', { name: `Destination ${suffix}`, folderId: folder.id });
    const sourcePath = `/boards/${source.slug}`;
    const destinationPath = `/boards/${destination.slug}`;

    try {
        const settings = { name: 'Release', description: 'Release steps', values: { approved: false },
            workflowFolder: '/release', files: ['/welcome.md'] };
        const workflow = await post(`${sourcePath}/workflows`, settings);
        const entry = crypto.randomUUID(), choose = crypto.randomUUID(), approve = crypto.randomUUID();
        const outside = crypto.randomUUID(), archived = crypto.randomUUID();
        await post(`${sourcePath}/flow-nodes`, { flowNodes: [
            { id: entry, type: 'start', title: 'Source entry', onSuccess: { flowNode: choose } },
            { id: choose, type: 'exclusive-gateway', title: 'Choose', workflow: workflow.id, spot: { x: 80, y: 80 },
                onSuccess: { flowNodes: [approve, outside] }, branchLabels: { [approve]: 'Approve', [outside]: 'Report' },
                routes: [{ condition: 'true', flowNode: approve }, { condition: 'false', flowNode: outside }] },
            { id: approve, type: 'human', title: 'Approve', workflow: workflow.id, spot: { x: 410, y: 140 },
                status: 'done', chat: 'release-chat', secondaryChats: ['release-review'] },
            { id: outside, type: 'human', title: 'Report separately' },
            { id: archived, type: 'note', note: 'Old instructions', workflow: workflow.id, archived: true },
        ] });
        const { flowNodes: [existing] } = await post(`${destinationPath}/flow-nodes`, { flowNodes: [
            { type: 'human', title: 'Existing', spot: { x: 0, y: 200 }, size: { w: 221, h: 108 } },
        ] });

        await page.setViewportSize({ width: 1024, height: 720 });
        await page.goto(`hybridflow/boards/${source.slug}`);
        const frame = page.getByTestId('content-workflow');
        await frame.click({ button: 'right', position: { x: 20, y: 12 }, timeout: 10000 });
        await page.getByText('Move to...', { exact: true }).hover({ timeout: 10000 });
        // Ant Design measures each transparent submenu at full size, then scales it to zero.
        // Moving the pointer during that transition can hit the canvas and close the submenu.
        const submenus = page.locator('.ant-dropdown-menu-submenu-popup:visible');
        const folderLabel = page.getByText(folder.name, { exact: true });
        await expect(submenus.filter({ has: folderLabel })).toHaveCSS('opacity', '1');
        await folderLabel.hover({ timeout: 10000 });
        const destinationItem = page.getByRole('menuitem', { name: destination.name, exact: true });
        await expect(submenus.filter({ has: destinationItem })).toHaveCSS('opacity', '1');
        await destinationItem.click({ timeout: 10000 });
        await expect(page.getByText(`Moved “Release” to “${destination.name}”.`)).toBeVisible();
        await expect(frame).toHaveCount(0);

        const from = await (await request.get(`${api}${sourcePath}`)).json();
        const to = await (await request.get(`${api}${destinationPath}`)).json();
        expect(from.workflows).toEqual([]);
        expect(from.flowNodes.map((node: { id: string }) => node.id).sort()).toEqual([entry, outside].sort());
        expect(from.flowNodes.find((node: { id: string }) => node.id === entry).onSuccess?.flowNode).toBeUndefined();
        expect(to.workflows).toMatchObject([{ id: workflow.id, ...settings }]);
        expect(to.flowNodes).toHaveLength(3);
        expect(to.flowNodes).toContainEqual(expect.objectContaining({ id: existing.id, spot: { x: 0, y: 200 } }));
        const history = await (await request.get(`${api}${sourcePath}?archived=1`)).json();
        const original = history.flowNodes.find((node: { id: string }) => node.id === archived);
        expect(original).toMatchObject({ archived: true, note: 'Old instructions' });
        expect(original.workflow).toBeUndefined();
        const movedChoice = to.flowNodes.find((node: { id: string }) => node.id === choose);
        const movedApproval = to.flowNodes.find((node: { id: string }) => node.id === approve);
        expect(movedChoice).toMatchObject({ workflow: workflow.id, onSuccess: { flowNodes: [approve] },
            branchLabels: { [approve]: 'Approve' }, routes: [{ condition: 'true', flowNode: approve }] });
        expect(movedChoice.branchLabels).not.toHaveProperty(outside);
        expect(movedApproval).toMatchObject({ workflow: workflow.id, status: 'done', chat: 'release-chat',
            secondaryChats: ['release-review'] });
        expect(movedChoice.spot.y).toBeGreaterThan(308);
        expect(movedApproval.spot.y - movedChoice.spot.y).toBe(60);
        expect(movedApproval.spot.x - movedChoice.spot.x).toBe(330);

        await page.goto(`hybridflow/boards/${destination.slug}`);
        await expect(frame).toHaveAttribute('data-workflow-id', workflow.id);
        await expect(page.getByTestId('content-workflow-label')).toHaveText('Release');
    } finally {
        await request.delete(`${api}${sourcePath}`);
        await request.delete(`${api}${destinationPath}`);
        await request.delete(`${api}/folders/boards/${folder.id}`);
    }
});
