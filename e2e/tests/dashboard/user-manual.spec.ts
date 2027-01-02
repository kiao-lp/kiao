import { test, expect, resetViewState, flushViewState, type Page } from '../harness';

const reader = (page: Page) => page.getByRole('region', { name: 'User manual', exact: true });

const readManual = async (page: Page) => {
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'User manual', exact: true }).click();
};

test.beforeEach(resetViewState);
test.afterEach(async ({ page }) => {
    await flushViewState(page);
    await resetViewState();
});

test('keeps document help after the layout switches as the panel narrows', async ({ page }) => {
    await page.route('**/api/files/config/dashboard-view-state*.json', route => route.fulfill({
        json: { version: 1, global: { toolBars: { off: ['left', 'right'] } }, folders: {}, files: {} },
    }));
    const center = page.getByTestId('tool-bar-center');
    const strip = center.locator(':scope > .ant-tabs > .ant-tabs-nav');
    const actions = strip.locator('.cms-tool-bar-actions');
    const help = strip.getByRole('button', { name: 'Panel documentation' });

    for (const { path, action, topic } of [
        { path: 'works', action: 'Refresh file list', topic: 'Browse and search files' },
        { path: 'smoke/passage-link.md', action: 'Show Mindmap', topic: 'Share a passage' },
    ]) {
        await page.setViewportSize({ width: 1180, height: 800 });
        await page.goto(path);
        const otherAction = actions.getByRole('button', { name: action });
        await expect(otherAction).toBeVisible();
        await expect(strip.getByRole('button').last()).toHaveAccessibleName('Panel documentation');
        expect((await help.boundingBox())!.x).toBeGreaterThan((await otherAction.boundingBox())!.x);

        await page.setViewportSize({ width: 210, height: 800 });
        await expect(help).toBeInViewport({ ratio: 1 });
        await help.click();
        await expect(page.getByRole('menuitem', { name: topic })).toBeVisible();
    }
});

test('icon tabs show their name across the hit area and on keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 800 });
    await page.goto('smoke/passage-link.md?manual=dcms/markdown.md');
    const center = page.getByTestId('tool-bar-center');
    const document = center.getByRole('tab', { name: 'Document', exact: true });
    const manual = center.getByRole('tab', { name: 'User manual', exact: true });
    const tip = page.getByRole('tooltip');

    for (const tab of [document, manual]) {
        const icon = tab.locator('svg');
        await expect(icon).toBeVisible();
        const { width } = (await icon.boundingBox())!;
        expect((await tab.boundingBox())!.width).toBeCloseTo(width);
        expect((await tab.locator('..').boundingBox())!.width).toBeCloseTo(width);
    }

    await document.hover({ position: { x: 2, y: 2 } });
    await expect(tip.locator('strong')).toHaveText(['Document']);
    await page.mouse.move(0, 0);
    await expect(tip).toBeHidden();

    await manual.hover();
    await expect(tip).toHaveText(['User manual']);
    expect(await manual.evaluate(element => element.closest('[title]') === null
        && element.querySelector('title, [title]') === null)).toBe(true);
    await page.mouse.move(0, 0);
    await expect(tip).toBeHidden();

    await manual.focus();
    await page.keyboard.press('Home');
    await expect(document).toBeFocused();
    await expect(tip.locator('strong')).toHaveText(['Document']);
    await page.keyboard.press('Enter');
    await expect(document).toHaveAttribute('aria-selected', 'true');
});

test('reads the contents, follows a contextual heading and shares a workspace-independent address', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1180, height: 450 });
    const work = new URL('smoke/passage-link.md?view=compact#section', baseURL);
    await page.goto(work.href);
    const documentPreview = page.getByTestId('tool-bar-center').locator('.configured-markdown-container').first();
    await expect(documentPreview).toBeVisible();
    await documentPreview.evaluate(element => element.setAttribute('data-manual-test', 'retained'));

    await readManual(page);
    await expect(reader(page).getByRole('heading', { name: 'Kiao user manual', exact: true })).toBeVisible();
    await reader(page).evaluate(pane => { pane.scrollTop = pane.scrollHeight; });
    await expect.poll(() => reader(page).evaluate(pane => pane.scrollTop)).toBeGreaterThan(0);
    await readManual(page);
    await expect.poll(() => reader(page).evaluate(pane => pane.scrollTop)).toBe(0);
    await reader(page).getByRole('link', { name: 'Read, edit and share Markdown' }).click();
    await expect(reader(page).getByRole('heading', { name: 'Read and edit Markdown' })).toBeVisible();
    await page.goBack();
    await expect(reader(page).getByRole('heading', { name: 'Kiao user manual', exact: true })).toBeVisible();
    await page.goForward();
    await expect(reader(page).getByRole('heading', { name: 'Read and edit Markdown' })).toBeVisible();
    await page.getByRole('button', { name: 'Close user manual' }).click();
    await expect(page).toHaveURL(work.href);
    await expect(documentPreview).toHaveAttribute('data-manual-test', 'retained');

    const controls = page.getByTestId('tool-bar-center').getByRole('button', { name: 'Panel documentation' });
    await controls.focus();
    await page.keyboard.press('Enter');
    const item = page.getByRole('menuitem', { name: 'Share a passage' });
    await expect(item).toBeVisible();
    await item.press('Enter');
    const heading = reader(page).getByRole('heading', { name: 'Share a passage' });
    await expect(heading).toBeInViewport();
    await expect.poll(async () => (await heading.boundingBox())!.y - (await reader(page).boundingBox())!.y).toBeLessThan(25);
    expect(new URL(page.url()).searchParams.get('manual')).toBe('dcms/markdown.md#share-a-passage');
    expect(new URL(page.url()).hash).toBe('#section');

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy manual link' }).click();
    await expect(page.getByText('Link to the manual copied.')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const standalone = new URL(copied);
    expect(standalone.pathname).toBe(new URL(baseURL!).pathname);
    expect([...standalone.searchParams]).toEqual([['manual', 'dcms/markdown.md#share-a-passage']]);
    const shared = await context.newPage();
    await shared.goto(copied);
    await expect(reader(shared).getByRole('heading', { name: 'Share a passage' })).toBeInViewport();
    await shared.close();
});

test('highlights the quoted passage and keeps controls usable after moving and resizing the panel', async ({ page }) => {
    await page.goto('smoke/passage-link.md#text=The%20lantern%20is%20lit%20at%20dusk');
    const highlights = () => page.evaluate(() => Array.from(CSS.highlights.get('dashboard-passage') ?? [], range => range.toString()));
    await expect.poll(highlights).toContain('The lantern is lit at dusk');
    const tree = page.getByTestId('tool-bar-left');
    await tree.getByRole('button', { name: 'Panel documentation' }).click();
    await page.getByRole('menuitem', { name: 'Using the file tree' }).click();
    await expect.poll(highlights).toEqual(['The lantern is lit at dusk', 'Open File tree to browse all the files']);

    await page.getByRole('tab', { name: 'User manual', exact: true }).click({ button: 'right' });
    await page.getByTestId('layout-cell-user-manual-right').click();
    await page.keyboard.press('Escape');
    const side = page.getByTestId('tool-bar-right');
    await expect(side.getByRole('region', { name: 'User manual' })).toBeVisible();
    await expect.poll(highlights).toContain('Open File tree to browse all the files');
    await side.getByRole('button', { name: 'Manual zoom' }).click();
    await page.getByRole('menuitem', { name: '125%' }).click();
    await expect(side.locator('.cms-manual-reading-column')).toHaveCSS('zoom', '1.25');

    const divider = (await page.getByTestId('split-resize-right').boundingBox())!;
    const sideWidth = (await side.boundingBox())!.width;
    const x = divider.x + divider.width / 2;
    const y = divider.y + divider.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + sideWidth - 160, y, { steps: 6 });
    await page.mouse.up();
    await expect(side.getByRole('button', { name: 'Close user manual' })).toBeInViewport({ ratio: 1 });
    await expect(side.getByRole('button', { name: 'Manual zoom' })).toBeInViewport({ ratio: 1 });
    await side.locator('.ant-tabs-nav-more').hover();
    await expect(page.getByRole('option', { name: 'Conversations', exact: true })).toHaveText('Conversations');
    await page.mouse.move(0, 0);

    await page.setViewportSize({ width: 390, height: 800 });
    await expect(reader(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close user manual' })).toBeInViewport();
    await page.getByRole('button', { name: 'Close user manual' }).click();
    await expect(reader(page)).toHaveCount(0);
    await expect.poll(highlights).toEqual(['The lantern is lit at dusk']);
});

test('recovers an unavailable page and closes from the layout grid', async ({ page }) => {
    await page.goto('works?manual=obsolete.md');
    await expect(reader(page).getByRole('status')).toContainText('This page is unavailable.');
    await reader(page).getByRole('link', { name: 'Go to the manual contents' }).click();
    await expect(reader(page).getByRole('heading', { name: 'Kiao user manual', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'User manual', exact: true }).click({ button: 'right' });
    await page.getByTestId('layout-cell-user-manual-center').click();
    await expect(reader(page)).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('manual')).toBe(false);
});
