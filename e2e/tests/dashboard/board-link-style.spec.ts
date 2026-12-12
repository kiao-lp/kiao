import { test, expect, workerApi, resetViewState, flushViewState } from '../harness';

test('chooses and persists each link style beside the status, independently for each board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 845, height: 795 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const boards: string[] = [];
    const arrow = page.getByTestId('content-link');
    const strip = page.getByTestId('tool-bar-right').locator('.ant-tabs-nav');
    const style = strip.getByRole('button', { name: 'Tracé des liens', exact: true });
    const openBoard = async (slug: string) => {
        await page.goto('boards/' + slug);
        await expect(arrow).toBeVisible();
        if (!await style.isVisible()) await page.getByRole('button', { name: 'Board settings' }).click();
        await expect(strip.getByRole('button', { name: 'Board status' })).toBeVisible();
        await expect(style).toBeVisible();
    };
    const choose = async (label: string) => {
        await style.click();
        const choice = page.getByRole('menuitemradio', { name: label, exact: true });
        await expect(choice.locator('svg path')).toHaveAttribute('d', /^M/);
        await choice.click();
    };
    try {
        for (const suffix of ['One', 'Two']) {
            const result = await request.post(api, { data: { name: `Links ${suffix} ${crypto.randomUUID()}` } });
            expect(result.ok(), await result.text()).toBe(true);
            const { board } = await result.json();
            boards.push(board.slug);
            expect(board.linkStyle).toBe('curves');
            const to = crypto.randomUUID();
            const created = await request.post(`${api}/${board.slug}/flow-nodes`, { data: { flowNodes: [
                { title: 'From', type: 'human', size: { w: 180, h: 80 }, spot: { x: 35, y: 40 }, onSuccess: { flowNode: to } },
                { id: to, title: 'To', type: 'human', size: { w: 180, h: 80 }, spot: { x: 460, y: 230 } },
            ] } });
            expect(created.ok(), await created.text()).toBe(true);
        }
        await openBoard(boards[0]);
        await expect(arrow).toHaveAttribute('d', / C /);
        await choose('B · Couloirs arrondis');
        await expect(arrow).toHaveAttribute('d', / Q /);
        await openBoard(boards[0]);
        await expect(style).toHaveAccessibleDescription('B · Couloirs arrondis');
        await expect(arrow).toHaveAttribute('d', / Q /);

        await expect(style).toBeInViewport({ ratio: 1 });
        await expect(style).toHaveText('');
        const status = strip.getByRole('button', { name: 'Board status' });
        expect((await style.boundingBox())!.width).toEqual((await status.boundingBox())!.width);
        await choose('Lignes droites');
        await expect(arrow).toHaveAttribute('d', /^M [^LCQ]+ L [^LCQ]+$/);
        await openBoard(boards[1]);
        await expect(style).toHaveAccessibleDescription('A · Courbes adaptatives');
        await expect(arrow).toHaveAttribute('d', / C /);
        await openBoard(boards[0]);
        await expect(style).toHaveAccessibleDescription('Lignes droites');
        await expect(arrow).toHaveAttribute('d', /^M [^LCQ]+ L [^LCQ]+$/);
        await choose('A · Courbes adaptatives');
        await expect(arrow).toHaveAttribute('d', / C /);

        const blocker = crypto.randomUUID();
        const added = await request.post(`${api}/${boards[0]}/flow-nodes`, { data: { flowNodes: [{
            id: blocker, type: 'human', title: 'Obstacle', size: { w: 145, h: 125 }, spot: { x: 277, y: 116 },
        }] } });
        expect(added.ok(), await added.text()).toBe(true);
        await openBoard(boards[0]);
        await expect(page.locator(`[data-flow-node="${blocker}"]`)).toBeVisible();
        const crossesBlocker = () => arrow.evaluate((el, id) => {
            const path = el as SVGPathElement;
            const screen = path.getScreenCTM()!;
            const rect = document.querySelector(`[data-flow-node="${id}"]`)!.getBoundingClientRect();
            for (let i = 0; i < path.getTotalLength(); i += 3) {
                const p = path.getPointAtLength(i).matrixTransform(screen);
                if (p.x > rect.left && p.x < rect.right && p.y > rect.top && p.y < rect.bottom) return true;
            }
            return false;
        }, blocker);
        await expect.poll(crossesBlocker).toBe(false);
        await choose('Lignes droites');
        await expect.poll(crossesBlocker).toBe(true);
        await choose('B · Couloirs arrondis');
        await expect.poll(crossesBlocker).toBe(false);
    } finally {
        for (const slug of boards) await request.delete(api + '/' + slug);
        if (page.url().includes('/dashboard/')) await flushViewState(page);
        await resetViewState();
    }
});
