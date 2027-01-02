import { test, expect, workerApi, resetViewState, flushViewState } from '../harness';

test('chooses and persists each link style beside the status, independently for each board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 845, height: 795 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const boards: string[] = [];
    const arrow = page.getByTestId('content-link');
    const strip = page.getByTestId('tool-bar-right').locator('.ant-tabs-nav');
    const style = strip.getByRole('button', { name: 'Link style', exact: true });
    const openBoard = async (slug: string) => {
        await page.goto('hybridflow/boards/' + slug);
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
        await choose('B · Rounded lanes');
        await expect(arrow).toHaveAttribute('d', / Q /);
        await openBoard(boards[0]);
        await expect(style).toHaveAccessibleDescription('B · Rounded lanes');
        await expect(arrow).toHaveAttribute('d', / Q /);

        await expect(style).toBeInViewport({ ratio: 1 });
        await expect(style).toHaveText('');
        const status = strip.getByRole('button', { name: 'Board status' });
        expect((await style.boundingBox())!.width).toEqual((await status.boundingBox())!.width);
        await choose('Straight lines');
        await expect(arrow).toHaveAttribute('d', /^M [^LCQ]+ L [^LCQ]+$/);
        await openBoard(boards[1]);
        await expect(style).toHaveAccessibleDescription('A · Adaptive curves');
        await expect(arrow).toHaveAttribute('d', / C /);
        await openBoard(boards[0]);
        await expect(style).toHaveAccessibleDescription('Straight lines');
        await expect(arrow).toHaveAttribute('d', /^M [^LCQ]+ L [^LCQ]+$/);
        await choose('A · Adaptive curves');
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
        await choose('Straight lines');
        await expect.poll(crossesBlocker).toBe(true);
        await choose('B · Rounded lanes');
        await expect.poll(crossesBlocker).toBe(false);
    } finally {
        for (const slug of boards) await request.delete(api + '/' + slug);
        if (page.url().includes('/dashboard/')) await flushViewState(page);
        await resetViewState();
    }
});

test('joins one output schema to multiple successor strokes and tracks board edits', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await page.setViewportSize({ width: 1740, height: 900 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: 'Schemas ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = api + '/' + board.slug;
    const [schema, write, check, revise, deliver] = Array.from({ length: 5 }, () => crypto.randomUUID());
    const links = page.getByTestId('schema-link');
    const first = page.locator(`[data-testid="schema-link"][data-from="${write}"]`);
    const checkJunctions = async () => {
        await expect(links).toHaveCount(2);
        for (const link of await links.all()) {
            await expect(link).toHaveAttribute('data-schema', schema);
            expect(await link.evaluate(el => {
                const dotted = el as SVGPathElement;
                const { from, to } = dotted.dataset;
                const arrow = document.querySelector<SVGPathElement>(
                    `[data-testid="content-link"][data-from="${from}"][data-to="${to}"]`)!;
                const end = dotted.getPointAtLength(dotted.getTotalLength());
                const style = getComputedStyle(dotted);
                if (style.markerEnd !== 'none' || style.strokeDasharray === 'none' ||
                    parseFloat(style.strokeWidth) >= parseFloat(getComputedStyle(arrow).strokeWidth)) return false;
                const length = arrow.getTotalLength();
                for (let i = 10; i < length - 10; i++) {
                    const p = arrow.getPointAtLength(i);
                    if (Math.hypot(end.x - p.x, end.y - p.y) <= 1) return true;
                }
                return false;
            })).toBe(true);
        }
    };
    try {
        const size = { w: 180, h: 80 };
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: schema, title: 'Report', type: 'value', valueType: 'json-schema', value: { type: 'object' }, size, spot: { x: 355, y: 40 } },
            { id: write, title: 'Write', type: 'ai', size, spot: { x: 30, y: 260 }, outputType: schema, onSuccess: { flowNode: check } },
            { id: check, title: 'Check', type: 'human', size, spot: { x: 375, y: 395 } },
            { id: revise, title: 'Revise', type: 'human', size, spot: { x: 640, y: 245 }, outputType: schema, onSuccess: { flowNode: deliver } },
            { id: deliver, title: 'Deliver', type: 'human', size, spot: { x: 650, y: 545 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        await checkJunctions();
        const hint = page.getByRole('img', { name: /Write.*Report.*Check/ });
        await hint.focus();
        await expect(page.getByRole('tooltip')).toContainText('Output schema');
        await expect(hint.locator('title')).toHaveCount(0);
        await page.getByTestId('content-canvas').focus();
        const settings = page.getByTestId('tool-bar-right');
        const options = settings.getByRole('tab', { name: 'Options', exact: true });
        const group = settings.getByRole('group', { name: 'Cards and links' });
        const toggle = group.getByRole('checkbox', { name: 'Show output schema links' });
        const openOptions = async () => {
            if (!await options.isVisible()) await page.getByRole('button', { name: 'Board settings' }).click();
            await options.click();
        };
        await openOptions();
        await expect(toggle).toBeChecked();
        await expect(toggle).not.toHaveAttribute('title');
        await toggle.focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Show output schema links' })).toBeVisible();
        await toggle.press('Space');
        await expect(toggle).not.toBeChecked();
        await expect(links).toHaveCount(0);
        await expect(hint).toHaveCount(0);
        await expect(page.getByTestId('content-link')).toHaveCount(2);
        await expect(page.locator(`[data-flow-node="${schema}"]`)).toBeVisible();
        await page.reload();
        await openOptions();
        await expect(toggle).not.toBeChecked();
        await expect(links).toHaveCount(0);
        await toggle.click();
        await expect(toggle).toBeChecked();
        await checkJunctions();
        const initial = await first.getAttribute('d');
        const move = await request.patch(path + '/flow-nodes/' + check, { data: { spot: { x: 290, y: 530 } } });
        expect(move.ok(), await move.text()).toBe(true);
        await expect(first).not.toHaveAttribute('d', initial!);
        await checkJunctions();
        for (const linkStyle of ['lanes', 'straight']) {
            const before = await first.getAttribute('d');
            const update = await request.patch(path, { data: { linkStyle } });
            expect(update.ok(), await update.text()).toBe(true);
            await expect(first).not.toHaveAttribute('d', before!);
            await checkJunctions();
        }
        const clear = await request.patch(path + '/flow-nodes/' + write, { data: { outputType: '' } });
        expect(clear.ok(), await clear.text()).toBe(true);
        await expect(first).toHaveCount(0);
        await expect(links).toHaveCount(1);
        await expect(page.getByTestId('content-link')).toHaveCount(2);
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
