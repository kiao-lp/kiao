import { test, expect, Locator, Page, restoreFixture } from '../../harness';

const TIMEOUT = 15000;
const FILE = 'folder-a/Mindmap.mmap.json';

const BAR_SELECTORS = [
    'Text size of a new note',
    'Shape of a new note',
    'Border weight of a new note',
    'Border colour of a new note',
    'Background colour of a new note'
];

const NOTE_SELECTORS = [
    'Vertical alignment', 'Horizontal alignment', 'Text size',
    'Border weight', 'Border color', 'Shape', 'Background color', 'Z-index'
];

/**
 * The list that is open.
 *
 * antd does not take a closed list out of the page: it plays a leave animation over it, and for as
 * long as that lasts the list still has a box and still carries every class it had. So the one
 * being read is the one that is neither hidden nor on its way out — anything looser matches two
 * lists at once, which Playwright reports as a strict-mode violation rather than as a wait.
 */
const OPEN_LIST = '.ant-select-dropdown:visible:not([class*="-leave"])';

/**
 * Opens a selector's list and reports, for every option in it, whether the item is drawn whole:
 * antd clips an option that outgrows the list rather than widening the list, so an item asked for
 * more room than it has is exactly what a list matched to a one-swatch box produces.
 */
const listedWhole = async (page: Page, select: Locator): Promise<boolean[]> => {
    // Opened onto a page showing no list, so the one that comes up is the only one there.
    await expect(page.locator(OPEN_LIST)).toHaveCount(0, { timeout: TIMEOUT });
    await select.click();
    const popup = page.locator(OPEN_LIST);
    await expect(popup).toBeVisible({ timeout: TIMEOUT });

    const options = popup.locator('.ant-select-item-option-content');
    await expect.poll(() => options.count(), { timeout: TIMEOUT }).toBeGreaterThan(1);

    const fits = await options.evaluateAll(
        (items) => items.map(item => item.scrollWidth <= item.clientWidth));

    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden({ timeout: TIMEOUT });
    return fits;
};

/**
 * The specs of this map all write it — notes dragged, grouped, resized — and a worker runs them
 * one after another in one store, so each starts from the fixture rather than from whatever the
 * last of them left behind.
 */
test.beforeEach(async ({ request }) => { await restoreFixture(request, FILE); });

test('mindmap: compact formatting controls wrap in a narrow tab strip', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(FILE);
    const toolbar = page.locator('.mindmap-toolbar');
    const border = page.getByRole('combobox', { name: 'Border weight of a new note' });
    const trigger = toolbar.locator('.mindmap-style-select').filter({ has: border });
    const applyStyle = toolbar.getByRole('button', { name: 'Apply this style to the selected notes' });

    await expect(trigger).toBeVisible({ timeout: 4 * TIMEOUT });
    const wideHeight = (await toolbar.boundingBox())!.height;
    const triggerSize = (await trigger.boundingBox())!;
    expect(triggerSize.width).toBeLessThanOrEqual((await applyStyle.boundingBox())!.width + 1);
    expect(triggerSize.width).toBeGreaterThanOrEqual(24);
    expect(triggerSize.height).toBeGreaterThanOrEqual(24);
    await expect(trigger.locator('[title]:not([title=""])')).toHaveCount(0);

    await page.setViewportSize({ width: 360, height: 720 });
    await expect.poll(async () => (await toolbar.boundingBox())!.height).toBeGreaterThan(wideHeight);
    // With both side panels open, the central strip scrolls past the companion-file selector.
    const zoom = toolbar.getByRole('button', { name: 'Zoom', exact: true });
    await zoom.scrollIntoViewIfNeeded();
    await expect(zoom).toBeInViewport({ ratio: 1 });
    await zoom.click();
    const current = page.getByRole('menuitem', { name: '100%', exact: true });
    await expect(current).toBeInViewport({ ratio: 1 });
    const controlSize = await toolbar.evaluate(el => getComputedStyle(el).getPropertyValue('--kiao-control-font-size').trim());
    await expect(current).toHaveCSS('font-size', controlSize);
    await page.keyboard.press('Escape');

    await border.focus();
    const tooltip = page.getByRole('tooltip').filter({ hasText: 'Border weight of a new note' });
    await expect(tooltip).toHaveText('Border weight of a new note: 1 px');
    await border.press('ArrowDown');
    const option = page.locator(OPEN_LIST).getByText('8 px', { exact: true });
    await expect(option).toBeVisible();
    await expect(option).toHaveCSS('font-size', controlSize);
    await expect(tooltip).toBeHidden();
    await border.press('Escape');

    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(async () => (await toolbar.boundingBox())!.height).toBe(wideHeight);
});

test('mindmap: the note-style lists are as wide as what they offer', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto(FILE);
    const mindmap = page.locator('.mindmap');
    // The first navigation of a run waits on the plugins being compiled and loaded, which is
    // longer than anything the test itself waits for.
    await expect(mindmap).toBeVisible({ timeout: 4 * TIMEOUT });

    // The bar: the style the next note will be made with.
    for (const title of BAR_SELECTORS) {
        const select = page.locator('.cms-tool-bar-controls').getByRole('combobox', { name: title, exact: true });
        expect(await listedWhole(page, select), title).not.toContain(false);
    }

    // The note's own toolbar, which offers the same pictures over the note being edited.
    await mindmap.click({ position: { x: 20, y: 20 } }); // leave VISUALIZE mode
    await page.locator('.mindmap-rect').filter({ hasText: 'Note A' }).click();
    const toolbar = page.locator('.mindmap-note-edit-toolbar');
    await expect(toolbar).toBeVisible({ timeout: TIMEOUT });

    for (const title of NOTE_SELECTORS) {
        expect(await listedWhole(page, toolbar.getByRole('combobox', { name: title, exact: true })), title)
            .not.toContain(false);
    }

    expect(pageErrors).toEqual([]);
});
