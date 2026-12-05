import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test.describe('layout visibility', () => {
    test.afterEach(resetViewState);

    test('keeps three columns proportional and switches layouts when a desktop window is docked', async ({ page, request }) => {
        const layouts = {
            'dashboard-view-state.json': { off: [], selected: { right: 'conversations' } },
            'dashboard-view-state-small.json': { off: ['left', 'right'], secondCentralArea: true },
        };
        for (const [name, toolBars] of Object.entries(layouts)) {
            const response = await request.put(`${workerApi()}/config/${name}`, {
                data: { version: 1, global: { toolBars }, folders: {}, files: {} },
            });
            expect(response.ok()).toBeTruthy();
        }
        await page.setViewportSize({ width: 1920, height: 900 });
        await page.goto('works');
        const conversation = page.getByTestId('tool-bar-right').locator('.chat-prompt');
        await expect(conversation).toBeVisible();
        const columns = page.locator('.main-area .cms-tool-bar-side');
        const widths = () => columns.evaluateAll(elements => elements.map(el => el.getBoundingClientRect().width));
        const drag = async (handleBefore: 'center' | 'right', distance: number) => {
            const handle = page.getByTestId(`split-resize-${handleBefore}`);
            const box = (await handle.boundingBox())!;
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + distance, y);
            await page.mouse.up();
        };
        await expect(columns).toHaveCount(3);
        const [left, center, right] = await widths();
        const third = (left + center + right) / 3;
        await drag('center', third - left);
        await drag('right', right - third);

        for (const width of [1920, 1440, 1100]) {
            await page.setViewportSize({ width, height: 900 });
            const [left, center, right] = await widths();
            expect(Math.max(left, center, right) - Math.min(left, center, right)).toBeLessThan(3);
            expect(left + center + right).toBeGreaterThan(width - 30);
            const panel = (await conversation.boundingBox())!;
            expect(panel.width).toBeLessThanOrEqual(right);
            expect(panel.x + panel.width).toBeLessThanOrEqual(width);
        }

        const before = await widths();
        await drag('right', -60);
        const adjusted = await widths();
        expect(adjusted[0]).toBeCloseTo(before[0], 0);
        expect(adjusted[2] - before[2]).toBeCloseTo(60, 0);

        await page.setViewportSize({ width: 960, height: 900 });
        await expect(columns).toHaveCount(1);
        await expect(page.getByTestId('tool-bar-center-2')).toBeVisible();
        await page.getByTestId('bar-toggle-center-2').click();
        await page.setViewportSize({ width: 1100, height: 900 });
        await expect(columns).toHaveCount(3);
        expect(await widths()).toEqual(adjusted);
        await page.reload();
        await expect(columns).toHaveCount(3);
        expect(await widths()).toEqual(adjusted);
        await page.setViewportSize({ width: 960, height: 900 });
        await expect(columns).toHaveCount(1);
        await expect(page.getByTestId('tool-bar-center-2')).toHaveCount(0);
    });

    test('fits saved pixel widths and their resize handles inside a narrow window', async ({ page, request }) => {
        const config = `${workerApi()}/config/dashboard-view-state-small.json`;
        const seeded = await request.put(config, {
            data: { version: 1, global: { toolBars: { off: [], width: { left: 500, right: 650 } } }, folders: {}, files: {} },
        });
        expect(seeded.ok()).toBeTruthy();
        await page.setViewportSize({ width: 390, height: 800 });
        await page.goto('works');
        const center = page.getByTestId('tool-bar-side-center');
        const right = page.getByTestId('tool-bar-side-right');
        await expect(right).toBeVisible();
        expect((await center.boundingBox())!.width).toBeGreaterThan(70);
        const box = (await right.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        await expect(page.getByTestId('split-resize-right')).toBeInViewport();
        await flushViewState(page);
        const saved = await (await request.get(config)).json();
        expect(saved.global.toolBars.weights).toEqual({
            left: expect.any(Number), center: expect.any(Number), right: expect.any(Number),
        });
        expect(saved.global.toolBars.width).toBeUndefined();
        await page.reload();
        await expect(right).toBeVisible();
        expect((await right.boundingBox())!.width).toBe(box.width);
    });

    test('places the tools menu on the left, search in the middle, and visibility switches on the right', async ({ page }) => {
        await page.goto('');
        const banner = page.locator('.cms-top-banner');
        const menu = banner.getByRole('button', { name: 'Tools' });
        const search = banner.locator('.ant-input-affix-wrapper');
        const group = page.getByRole('group', { name: 'Layout visibility' });
        const ids = () => group.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('data-testid')));
        await expect(group).toBeVisible();
        expect(await ids()).toEqual(['bar-toggle-left', 'bar-toggle-center-2', 'bar-toggle-right']);
        await expect(page.getByTestId('bar-toggle-center')).toHaveCount(0);

        for (const width of [1280, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 800 });
            const bar = (await banner.boundingBox())!;
            const tools = (await menu.boundingBox())!;
            const input = (await search.boundingBox())!;
            const switches = (await group.boundingBox())!;
            expect(tools.x - bar.x).toBeCloseTo(16, 0);
            expect(tools.x + tools.width).toBeLessThanOrEqual(input.x);
            expect(input.x + input.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
            expect(switches.x + switches.width).toBeCloseTo(bar.x + bar.width - 16, 0);
        }

        await menu.click();
        await expect(page.getByRole('menuitem', { name: /Theme/ })).toBeVisible();
    });

    test('switches the second central area, keeping the first one and the split proportions', async ({ page }) => {
        await page.goto('');
        const first = page.getByTestId('tool-bar-center');
        const second = page.getByTestId('tool-bar-center-2');
        await expect(first).toBeVisible();
        await expect(second).toHaveCount(0);
        await expect(page.getByTestId('bar-toggle-center-2')).toHaveAccessibleName('Show the second central area');

        await page.getByTestId('bar-toggle-center-2').click();
        await expect(second).toBeVisible();
        await expect(page.getByTestId('bar-toggle-center-2')).toHaveAccessibleName('Hide the second central area');
        const firstWidth = (await first.boundingBox())!.width;
        const secondWidth = (await second.boundingBox())!.width;

        await page.getByTestId('bar-toggle-center-2').click();
        await expect(second).toHaveCount(0);
        await expect(first).toBeVisible();
        await expect(page.getByTestId('split-resize-center-2')).toHaveCount(0);
        await flushViewState(page);
        await page.reload();
        await expect(page.getByTestId('tool-bar-center-2')).toHaveCount(0);
        await expect(page.getByTestId('bar-toggle-center-2')).toHaveAccessibleName('Show the second central area');
        await expect(first).toBeVisible();

        await page.getByTestId('bar-toggle-center-2').click();
        await expect(second).toBeVisible();
        expect((await first.boundingBox())!.width).toBeCloseTo(firstWidth, 0);
        expect((await second.boundingBox())!.width).toBeCloseTo(secondWidth, 0);
        await expect(page.getByTestId('split-resize-center-2')).toBeVisible();
    });
});
