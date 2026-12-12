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
        await expect(page.getByTestId('tool-bar-left').getByRole('button', { name: 'Tools', exact: true })).toBeVisible();
        await expect(page.getByTestId('tool-bar-right').getByRole('group', { name: 'Layout visibility' })).toBeVisible();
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
        await expect(page.getByTestId('tool-bar-center').getByRole('button', { name: 'Tools', exact: true })).toBeVisible();
        await expect(page.getByTestId('tool-bar-center-2').getByRole('group', { name: 'Layout visibility' })).toBeVisible();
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

    test('puts Tools before the tabs and visibility switches before help', async ({ page, request }) => {
        const seeded = await request.put(`${workerApi()}/config/dashboard-view-state-small.json`, {
            data: { version: 1, global: { toolBars: { selected: { right: 'conversations' } } }, folders: {}, files: {} },
        });
        expect(seeded.ok()).toBeTruthy();
        await page.goto('works');
        const center = page.getByTestId('tool-bar-center');
        const strip = center.locator(':scope > .ant-tabs > .ant-tabs-nav');
        const menu = strip.getByRole('button', { name: 'Tools', exact: true });
        const tab = strip.getByRole('tab', { name: 'Document', exact: true });
        const help = strip.getByRole('button', { name: 'Panel documentation' });
        const group = page.getByRole('group', { name: 'Layout visibility' });
        const ids = () => group.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('data-testid')));
        await expect(group).toBeVisible();
        expect(await ids()).toEqual(['bar-toggle-left', 'bar-toggle-center-2', 'bar-toggle-right']);
        await expect(page.getByTestId('bar-toggle-center')).toHaveCount(0);
        await expect(page.getByPlaceholder('Search', { exact: true })).toHaveCount(0);

        for (const width of [1280, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 800 });
            await expect(menu).toBeInViewport({ ratio: 1 });
            await expect(group).toBeInViewport({ ratio: 1 });
            await expect(help).toBeInViewport({ ratio: 1 });
            const bar = (await strip.boundingBox())!;
            const tools = (await menu.boundingBox())!;
            const document = (await tab.boundingBox())!;
            const switches = (await group.boundingBox())!;
            const documentation = (await help.boundingBox())!;
            expect(bar.y).toBe(0);
            expect(tools.x + tools.width).toBeLessThanOrEqual(document.x);
            expect(switches.x + switches.width).toBeLessThanOrEqual(documentation.x);
            expect(documentation.x + documentation.width).toBeCloseTo(bar.x + bar.width - 8, 0);
        }

        await menu.hover();
        await expect(page.getByRole('tooltip').locator('strong')).toHaveText(['Tools']);

        await page.getByTestId('bar-toggle-left').click();
        await expect(page.getByTestId('tool-bar-left').getByRole('button', { name: 'Tools', exact: true })).toBeInViewport();
        await page.getByTestId('bar-toggle-right').click();
        const right = page.getByTestId('tool-bar-right');
        await expect(right.getByRole('group', { name: 'Layout visibility' })).toBeInViewport({ ratio: 1 });
        await expect(right.getByRole('button', { name: 'Panel documentation' })).toBeInViewport({ ratio: 1 });
        await page.getByTestId('bar-toggle-right').click();
        await page.getByTestId('bar-toggle-left').click();
        await expect(menu).toBeInViewport();

        await page.getByTestId('bar-toggle-center-2').click();
        const second = page.getByTestId('tool-bar-center-2');
        await expect(second.getByRole('group', { name: 'Layout visibility' })).toBeInViewport({ ratio: 1 });
        await expect(second.getByRole('button', { name: 'Panel documentation' })).toHaveCount(0);
        const area = (await second.boundingBox())!;
        const switches = (await group.boundingBox())!;
        expect(switches.x + switches.width).toBeCloseTo(area.x + area.width - 8, 0);
    });

    test('selects and remembers the voice input language from Tools', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 800 });
        await page.goto('');
        const tools = page.getByRole('button', { name: 'Tools', exact: true });
        const openLanguages = async () => {
            await tools.click();
            await page.getByRole('menuitem', { name: 'Voice input language' }).press('ArrowRight');
        };
        const french = page.getByRole('menuitemradio', { name: 'Français' });
        await openLanguages();
        await expect(page.getByRole('menuitemradio', { name: 'English (US)', checked: true })).toBeVisible();
        await expect(french).toBeInViewport();
        await french.press('Enter');
        await expect(tools).toHaveAttribute('aria-expanded', 'false');
        await flushViewState(page);
        await page.reload();
        await openLanguages();
        await expect(french).toHaveAttribute('aria-checked', 'true');
    });

    test('switches the second central area, keeping the first one and the split proportions', async ({ page }) => {
        await page.goto('');
        const first = page.getByTestId('tool-bar-center');
        const second = page.getByTestId('tool-bar-center-2');
        await expect(first).toBeVisible();
        await expect(second).toHaveCount(0);
        const toggle = page.getByTestId('bar-toggle-center-2');
        await expect(toggle).toHaveAccessibleName('Show the second central area');
        await toggle.hover();
        await expect(page.getByRole('tooltip').locator('strong')).toHaveText(['Show the second central area']);

        await toggle.click();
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
