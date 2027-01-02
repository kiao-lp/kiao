import { test, expect, resetViewState, workerApi } from '../harness';
import type { APIRequestContext, Page } from '@playwright/test';

test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
test.afterEach(resetViewState);

async function post(request: APIRequestContext, path: string, data: object) {
    const r = await request.post(path, { data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
}

async function withChain(page: Page, request: APIRequestContext, run: (path: string, ids: string[]) => Promise<void>) {
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const { board } = await post(request, boards, { name: `Layout ${crypto.randomUUID()}` });
    const path = `${boards}/${board.slug}`;
    try {
        const workflow = await post(request, path + '/workflows', { name: 'Chain' });
        const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
        await post(request, path + '/flow-nodes', { flowNodes: ids.map((id, i) => ({
            id, type: 'human', title: String(i + 1), workflow: workflow.id,
            size: { w: 180, h: 80 }, spot: { x: 10 + i * 200, y: 60 },
            onSuccess: { flowNode: ids[i + 1] },
        })) });
        await page.goto(`hybridflow/boards/${board.slug}`);
        for (const id of ids) {
            await page.locator(`[data-flow-node-id="${id}"]`).click({ modifiers: ['Control'] });
        }
        await expect(page.locator('[data-stretch]')).toHaveCount(8);
        await run(path, ids);
    } finally {
        await request.delete(path);
    }
}

test('new cards use the rendered bottom of a note and the actual width of their predecessor', async ({ page, request }) => {
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const { board } = await post(request, boards, { name: `Mixed sizes ${crypto.randomUUID()}` });
    const path = `${boards}/${board.slug}`;
    const [note, task, end] = Array.from({ length: 3 }, () => crypto.randomUUID());
    try {
        await post(request, path + '/flow-nodes', { flowNodes: [
            { id: note, type: 'note', note: Array(12).fill('A line in the review note.').join('\n\n'),
                size: { w: 200 }, spot: { x: 0, y: 10 } },
            { id: task, type: 'human', title: 'Review', size: { w: 170, h: 72 }, onSuccess: { flowNode: end } },
            { id: end, type: 'shutdown', title: 'End' },
        ] });
        await page.goto(`hybridflow/boards/${board.slug}`);
        const renderedHeight = await page.locator(`[data-flow-node-id="${note}"]`).evaluate(el => (el as HTMLElement).offsetHeight);
        expect(renderedHeight).toBeGreaterThan(108);
        await expect.poll(async () => {
            const { flowNodes } = await (await request.get(path)).json();
            return Object.fromEntries(flowNodes.map((n: { id: string; spot?: { x: number; y: number } }) => [n.id, n.spot]));
        }).toEqual({
            [note]: { x: 0, y: 10 },
            [task]: { x: 0, y: 10 + renderedHeight + 28 },
            [end]: { x: 170 + 40, y: 10 + renderedHeight + 28 },
        });
    } finally {
        await request.delete(path);
    }
});

test('the context menus offer serpentine layout only for a directed path', async ({ page, request }) => {
    await withChain(page, request, async (path, ids) => {
        const predicted = await post(request, path + '/layout/plan', { cards: ids });
        const moves: unknown[] = [];
        page.on('request', r => {
            if (r.method() === 'PATCH' && r.url().endsWith('/layout')) moves.push(r.postDataJSON().moves);
        });
        await page.keyboard.press('Control+1');
        await expect.poll(() => moves).toEqual([predicted.moves]);
        await expect.poll(async () => (await post(request, path + '/layout/plan', { cards: ids })).moves).toEqual([]);

        const serpentine = page.getByRole('menuitem', { name: 'Arrange in a serpentine layout', exact: true });
        const canvas = page.getByTestId('content-canvas');
        const emptySpot = { x: 20, y: 20 };
        const boardMenus = [
            { target: canvas, position: emptySpot, item: 'Paste here' },
            { target: page.getByTestId('content-workflow'), position: { x: 20, y: 12 }, item: 'Copy workflow as JSON' },
        ];
        for (const { target, position } of boardMenus) {
            await target.click({ button: 'right', position });
            await expect(serpentine).toBeVisible();
            await serpentine.press('Escape');
            await expect(serpentine).toBeHidden();
        }

        const card = page.locator(`[data-flow-node-id="${ids[0]}"]`);
        await card.click({ button: 'right' });
        const planned = page.waitForResponse(r => r.url().endsWith('/layout/plan'));
        await serpentine.click();
        const plan = await planned;
        expect(await plan.json()).toMatchObject({ moves: [] });
        expect(Object.keys(plan.request().postDataJSON().measuredHeights)).toHaveLength(3);
        expect(moves).toHaveLength(1);

        await page.locator(`[data-flow-node-id="${ids[1]}"]`).click({ modifiers: ['Control'] });
        await expect(page.locator('[data-flow-node-id][data-selected]')).toHaveCount(2);
        const refused = page.waitForResponse(r => r.url().endsWith('/layout/plan'));
        await page.keyboard.press('Control+1');
        expect(await (await refused).json()).toMatchObject({ error: expect.stringMatching(/Incompatible selection.*disconnected chains/) });
        const diagnostic = page.getByRole('alert').filter({ hasText: 'disconnected chains' });
        await expect(diagnostic).toContainText(ids[0]);
        await expect(diagnostic).toContainText(ids[2]);
        expect(moves).toHaveLength(1);

        for (const { target, position, item } of [...boardMenus, { target: card, position: undefined, item: 'Clone node' }]) {
            await target.click({ button: 'right', position });
            const otherItem = page.getByRole('menuitem', { name: item });
            await expect(otherItem).toBeVisible();
            await expect(serpentine).toHaveCount(0);
            await otherItem.press('Escape');
            await expect(otherItem).toBeHidden();
        }

        await canvas.click({ position: emptySpot });
        await expect(page.locator('[data-flow-node-id][data-selected]')).toHaveCount(0);
        await canvas.click({ button: 'right', position: emptySpot });
        await expect(page.getByRole('menuitem', { name: 'Paste here' })).toBeVisible();
        await expect(serpentine).toHaveCount(0);
    });
});

test('stretch previews cards, arrows, workflow and collisions, cancels and commits once', async ({ page, request }) => {
    await withChain(page, request, async (path, ids) => {
        await page.getByRole('button', { name: 'Zoom', exact: true }).click();
        await page.getByRole('menuitem', { name: '50%', exact: true }).click();
        const edge = page.locator('[data-stretch="e"]');
        const frame = page.getByTestId('content-workflow');
        const arrow = page.locator(`path[data-to="${ids[2]}"]`);
        const card = page.locator(`[data-flow-node="${ids[2]}"]`);
        const initial = await card.boundingBox();
        const width = (await frame.boundingBox())!.width;
        const tipX = () => arrow.evaluate(el => {
            const path = el as SVGPathElement;
            return path.getPointAtLength(path.getTotalLength()).x;
        });
        const x2 = await tipX();
        const writes: unknown[] = [];
        page.on('request', r => {
            if (r.method() === 'PATCH' && r.url().endsWith('/layout')) writes.push(r.postDataJSON().moves);
        });

        const move = async (dx: number) => {
            const b = (await edge.boundingBox())!;
            const x = b.x + b.width / 2, y = b.y + b.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + dx, y, { steps: 4 });
        };
        await move(-50);
        await expect(page.getByRole('img', { name: /Chevauchement/ }).first()).toBeAttached();
        expect((await frame.boundingBox())!.width).toBeLessThan(width);
        expect(await tipX()).toBeLessThan(x2);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        expect(await card.boundingBox()).toEqual(initial);
        expect(writes).toEqual([]);

        await move(-40);
        await page.mouse.up();
        await expect.poll(() => writes.length).toBe(1);
        expect(writes[0]).toHaveLength(2);
        expect(writes[0]).toEqual(expect.arrayContaining([
            { id: ids[1], ifMatch: 1, spot: { x: 170, y: 60 } },
            { id: ids[2], ifMatch: 1, spot: { x: 330, y: 60 } },
        ]));
        await expect.poll(async () => {
            const { flowNodes } = await (await request.get(path)).json();
            return flowNodes.find((n: { id: string }) => n.id === ids[2]).spot.x;
        }).toBe(330);
        expect((await card.boundingBox())!.width).toBe(initial!.width);
    });
});

test('a scrolled selection follows the pointer on both axes without moving the opposite edge', async ({ page, request }) => {
    const boards = `${workerApi()}/hybridflow-runner/boards`;
    const { board } = await post(request, boards, { name: `Selection ${crypto.randomUUID()}` });
    const path = `${boards}/${board.slug}`;
    try {
        const spots = [{ x: 10, y: 10 }, { x: 11, y: 310 }, { x: 410, y: 11 }, { x: 411, y: 311 }];
        const flowNodes = spots.map((spot, i) => ({
            id: crypto.randomUUID(), title: String(i), type: 'human', size: { w: 160, h: 80 }, spot,
        }));
        await post(request, path + '/flow-nodes', { flowNodes });
        await page.goto(`hybridflow/boards/${board.slug}`);
        for (const { id } of flowNodes) {
            await page.locator(`[data-flow-node-id="${id}"]`).click({ modifiers: ['Control'] });
        }
        const frame = page.getByTestId('selection-bounds');
        await expect(frame).toBeVisible();
        const canvas = page.getByTestId('content-canvas');
        await canvas.evaluate((canvas: HTMLElement) => {
            canvas.style.maxWidth = '400px';
            canvas.style.maxHeight = '270px';
            canvas.scrollTo(canvas.scrollWidth, canvas.scrollHeight);
            if (!canvas.scrollLeft || !canvas.scrollTop) throw new Error('Expected both scrollbars');
        });
        const initial = (await frame.boundingBox())!;
        const drag = async (handle: string, dx: number, dy: number) => {
            const edge = (await page.locator(`[data-stretch="${handle}"]`).boundingBox())!;
            const x = edge.x + edge.width / 2, y = edge.y + edge.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + dx, y + dy, { steps: 6 });
            await expect.poll(() => frame.boundingBox()).toEqual({
                ...initial, width: initial.width + dx, height: initial.height + dy,
            });
        };
        await drag('s', 0, -42);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect.poll(() => frame.boundingBox()).toEqual(initial);
        await drag('e', -60, 0);
        const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/layout'));
        await page.mouse.up();
        expect((await saved).ok()).toBe(true);
        await expect.poll(() => frame.boundingBox()).toEqual({ ...initial, width: initial.width - 60 });
        const snapshot = await (await request.get(path)).json();
        const byId = new Map(snapshot.flowNodes.map((n: { id: string; spot: unknown }) => [n.id, n.spot]));
        expect(flowNodes.map(n => byId.get(n.id))).toEqual([
            { x: 10, y: 10 }, { x: 11, y: 310 }, { x: 350, y: 11 }, { x: 351, y: 311 },
        ]);
        const beforeScroll = await canvas.evaluate(el => el.scrollWidth);
        await canvas.evaluate(el => el.scrollTo(0, 0));
        await expect.poll(() => canvas.evaluate(el => el.scrollWidth)).toBe(beforeScroll - 60);
    } finally {
        await request.delete(path);
    }
});
