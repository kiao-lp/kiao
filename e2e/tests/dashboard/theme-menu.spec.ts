import { test, expect, type Locator, type Page, resetViewState, flushViewState, workerApi } from '../harness';
import { contrast } from '../contrast';

const TIMEOUT = 15000;

/** Each menu opens on a motion of its own, and nothing is aimed at until it has stopped moving. */
const SETTLE_MS = 300;

const open = async (page: Page, path = '') => {
    const response = await page.goto(path);
    await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
    return response;
};

/**
 * Opens the tools menu on its theme submenu.
 *
 * Everything is scoped to what is on screen: choosing a theme re-renders the application under
 * the menu, and antd leaves the popup it was closing in the DOM for the length of its fade. An
 * unscoped locator finds that one, waits for it to become clickable, and never gets it.
 *
 * Visible is not yet still, so each step is given the motion that brings it before the next one is
 * aimed at it — the pattern the other menu-walking specs use.
 */
const openThemeMenu = async (page: Page) => {
    // Start from a closed menu: opening a second one while the first is still fading finds the
    // one on its way out.
    await expect(page.locator('.ant-dropdown:visible')).toHaveCount(0, { timeout: TIMEOUT });
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const theme = page.locator('.ant-dropdown-menu:visible').first()
        .locator('.ant-dropdown-menu-submenu-title').getByText('Theme', { exact: true });
    await expect(theme).toBeVisible({ timeout: TIMEOUT });
    await page.waitForTimeout(SETTLE_MS);
    await theme.hover();
    const popup = page.locator('.ant-dropdown-menu-submenu-popup:visible');
    await expect(popup).toBeVisible({ timeout: TIMEOUT });
    await page.waitForTimeout(SETTLE_MS);
    return popup;
};

/**
 * Picks a theme by its label, retrying the whole opening rather than failing on it.
 *
 * A submenu aimed at while it is still arriving is one the click misses — the point under it is
 * still the page behind — and the pointer then sits off the title holding it open, so it closes
 * and the item never comes back. Choosing a theme re-renders the application, which is exactly
 * when the next opening is slowest, so this is the ordinary case here rather than a rare one. The
 * click is bounded so a lost submenu costs one wait instead of the test's whole budget.
 */
const chooseTheme = async (page: Page, label: string) => {
    for (let attempt = 1; ; attempt += 1) {
        await page.keyboard.press('Escape');
        const popup = await openThemeMenu(page);
        try {
            await popup.getByText(label, { exact: true }).click({ timeout: TIMEOUT });
            return;
        } catch (err) {
            expect(attempt, `the tools menu never opened on ${label}: ${err}`).toBeLessThan(3);
        }
    }
};

const currentTheme = (page: Page) =>
    page.evaluate(() => document.documentElement.getAttribute('data-theme'));

/** What the page is actually painted with, as the browser resolves it. */
const backgroundColor = (page: Page) =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);

const textContrast = async (item: Locator) => {
    const { color, backgroundColor } = await item.evaluate(el => {
        const style = getComputedStyle(el);
        return { color: style.color, backgroundColor: style.backgroundColor };
    });
    return contrast(color, backgroundColor);
};

test.describe('theme menu', () => {
    test.afterEach(resetViewState);

    test('starts in Pro light and marks the active theme among three choices', async ({ page }) => {
        await resetViewState();
        const response = await open(page);
        expect(await response?.text()).toMatch(/<html[^>]+data-theme="pro-light"/);
        await expect.poll(() => currentTheme(page), { timeout: TIMEOUT }).toBe('pro-light');
        expect(await backgroundColor(page)).toBe('rgb(247, 245, 239)');

        const popup = await openThemeMenu(page);
        await expect(popup.locator('.ant-dropdown-menu-title-content'))
            .toHaveText(['Dark', 'Pro light', 'Pro dark'], { timeout: TIMEOUT });
        const pro = popup.getByRole('menuitemradio', { name: 'Pro light', checked: true });
        await expect(pro.locator('.anticon-check')).toBeVisible();
        await expect(popup.getByRole('menuitemradio', { name: 'Dark', exact: true, checked: false })).toBeVisible();
        await expect(popup.getByRole('menuitemradio', { name: 'Pro dark', checked: false })).toBeVisible();
        await expect(pro).toHaveCSS('font-family', /^"Atkinson Hyperlegible Next Variable",/);
        await expect(pro).toHaveCSS('font-size', '15px');
        await expect(pro).toHaveCSS('font-weight', '400');
        expect(await textContrast(pro)).toBeGreaterThanOrEqual(4.5);

        await chooseTheme(page, 'Dark');
        await expect.poll(() => currentTheme(page), { timeout: TIMEOUT }).toBe('dark');
        expect(await backgroundColor(page)).toBe('rgb(2, 5, 17)');
        await openThemeMenu(page);
        const dark = popup.getByRole('menuitemradio', { name: 'Dark', exact: true, checked: true });
        await expect(dark).toHaveCSS('font-family', /^"Atkinson Hyperlegible",/);
        await expect(dark).toHaveCSS('font-size', '14px');
        await expect(dark).toHaveCSS('font-weight', '400');

        await chooseTheme(page, 'Pro dark');
        await expect.poll(() => currentTheme(page)).toBe('pro-dark');
        expect(await backgroundColor(page)).toBe('rgb(17, 29, 40)');
        await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
        await openThemeMenu(page);
        const proDark = popup.getByRole('menuitemradio', { name: 'Pro dark', checked: true });
        await expect(proDark.locator('.anticon-check')).toBeVisible();
        await expect(proDark).toHaveCSS('font-family', /^"Atkinson Hyperlegible Next Variable",/);
        await expect(proDark).toHaveCSS('font-size', '15px');
        expect(await textContrast(proDark)).toBeGreaterThanOrEqual(4.5);
        await proDark.hover();
        await page.waitForTimeout(SETTLE_MS);
        expect(await textContrast(proDark)).toBeGreaterThanOrEqual(4.5);
    });

    test('scopes native controls and cards to the nearest palette', async ({ page }) => {
        await open(page);
        const styles = await page.evaluate(() => {
            const root = document.documentElement;
            const theme = root.dataset.theme;
            const panel = document.createElement('section');
            const button = document.createElement('button');
            const card = document.createElement('article');
            card.className = 'kiao-card';
            panel.append(button, card);
            document.body.append(panel);
            const read = () => [
                getComputedStyle(button).backgroundColor,
                getComputedStyle(button).borderRadius,
                getComputedStyle(card).backgroundColor,
                getComputedStyle(card).borderRadius,
            ];
            try {
                delete root.dataset.theme;
                const implicit = read();
                panel.dataset.theme = 'pro-light';
                const pro = read();
                panel.dataset.theme = 'pro-dark';
                const proDark = read();
                panel.dataset.theme = 'dark';
                const dark = read();
                panel.style.setProperty('--kiao-control-radius', '3px');
                panel.style.setProperty('--kiao-card-radius', '9px');
                return { implicit, pro, proDark, dark, customized: read() };
            } finally {
                if (theme !== undefined) root.dataset.theme = theme;
                panel.remove();
            }
        });
        expect(styles.pro).toEqual(['rgb(0, 88, 97)', '4px', 'rgb(255, 253, 248)', '5px']);
        expect(styles.implicit).toEqual(styles.pro);
        expect(styles.proDark).toEqual(['rgb(120, 216, 202)', '4px', 'rgb(25, 42, 56)', '5px']);
        expect(styles.dark).toEqual(['rgb(255, 242, 168)', '20px', 'rgb(28, 36, 56)', '27px']);
        expect(styles.customized).toEqual(['rgb(255, 242, 168)', '3px', 'rgb(28, 36, 56)', '9px']);
    });

    for (const label of ['Pro light', 'Pro dark']) {
        test(`${label} keeps the search field readable and keyboard focus visible in a narrow window`, async ({ page }) => {
            await page.setViewportSize({ width: 640, height: 450 });
            await open(page, 'welcome.md');
            if (label === 'Pro dark') await chooseTheme(page, label);
            const dialog = page.getByRole('dialog', { name: 'Search files' });
            const search = dialog.getByRole('textbox', { name: 'Search', exact: true });
            await page.keyboard.press('Control+Shift+F');
            await expect(search).toBeFocused();
            await expect(search).toBeInViewport({ ratio: 1 });
            await expect(search).toHaveCSS('font-size', '15px');
            const frame = dialog.locator('.ant-input-affix-wrapper');
            await expect(frame).toHaveCSS('outline-width', '3px');
            const colors = await frame.evaluate(el => {
                const border = getComputedStyle(el);
                const input = el.querySelector('input')!;
                return {
                    fill: border.backgroundColor, ring: border.outlineColor,
                    text: getComputedStyle(input).color, placeholder: getComputedStyle(input, '::placeholder').color,
                    surround: getComputedStyle(el.closest('.ant-modal-container')!).backgroundColor,
                };
            });
            expect(contrast(colors.placeholder, colors.fill)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(colors.text, colors.fill)).toBeGreaterThanOrEqual(7);
            expect(contrast(colors.ring, colors.surround)).toBeGreaterThanOrEqual(3);
            await page.keyboard.type('Budget');
            await expect(search).toHaveValue('Budget');
            const action = dialog.getByRole('button', { name: 'Search', exact: true });
            expect(await textContrast(action)).toBeGreaterThanOrEqual(4.5);
            await expect.poll(() => page.evaluate(() => [...document.fonts].some(face =>
                face.family.includes('Atkinson Hyperlegible Next') && face.status === 'loaded'))).toBe(true);
        });
    }

    test('Pro dark keeps the switch handle visible in both states on hover', async ({ page }) => {
        await open(page);
        await chooseTheme(page, 'Pro dark');
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        const filter = page.getByRole('switch', { name: 'Filter conversations by board' });
        for (const checked of [true, false]) {
            await filter.setChecked(checked);
            await filter.hover();
            await page.waitForTimeout(SETTLE_MS);
            const { handle, track } = await filter.evaluate(el => ({
                handle: getComputedStyle(el.querySelector('.ant-switch-handle')!, '::before').backgroundColor,
                track: getComputedStyle(el).backgroundColor,
            }));
            expect(contrast(handle, track)).toBeGreaterThanOrEqual(3);
        }
    });

    test('native diagrams follow the active palette and can switch mode locally', async ({ page }) => {
        await open(page);
        await chooseTheme(page, 'Dark');
        await flushViewState(page);

        for (const [path, selector] of [
            ['smoke/example.graph.json', '.graph-svg'],
            ['smoke/diagram.arch.md', '.archdia-svg'],
        ]) {
            await page.goto(path);
            const svg = page.locator(selector).first();
            await expect(svg).toHaveCSS('background-color', 'rgb(2, 5, 17)');
            await page.evaluate(() => document.documentElement.style.setProperty('--diagram-canvas-dark-bg', '#123456'));
            await expect(svg).toHaveCSS('background-color', 'rgb(18, 52, 86)');
            await page.getByRole('button', { name: 'Switch to light theme' }).click();
            await expect(svg).toHaveCSS('background-color', 'rgb(247, 245, 239)');
        }
    });

    for (const { label, id, mode, otherMode, background, alternate } of [
        { label: 'Pro light', id: 'pro-light', mode: 'light', otherMode: 'dark', background: 'rgb(247, 245, 239)', alternate: 'rgb(2, 5, 17)' },
        { label: 'Pro dark', id: 'pro-dark', mode: 'dark', otherMode: 'light', background: 'rgb(17, 29, 40)', alternate: 'rgb(247, 245, 239)' },
    ]) {
        test(`keeps ${label} across a full page load and a local diagram mode switch`, async ({ page }) => {
            await open(page);
            await chooseTheme(page, 'Dark');
            await chooseTheme(page, label);
            await expect.poll(() => currentTheme(page), { timeout: TIMEOUT }).toBe(id);
            await flushViewState(page);

            await page.reload();
            await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });

            await expect.poll(() => currentTheme(page), { timeout: TIMEOUT }).toBe(id);
            expect(await backgroundColor(page)).toBe(background);

            await page.goto('smoke/example.graph.json');
            const toolbar = page.getByRole('group', { name: 'Diagram controls' });
            const svg = page.locator('.graph-svg').first();
            await expect(svg).toHaveCSS('background-color', background);
            await expect(toolbar).toHaveAttribute('data-theme', id);
            const box = svg.locator('.graph-node-box').first();
            const { stroke, fill } = await box.evaluate(el => {
                const style = getComputedStyle(el);
                return { stroke: style.stroke, fill: style.fill };
            });
            expect(contrast(stroke, fill)).toBeGreaterThanOrEqual(3);
            await toolbar.getByRole('button', { name: `Switch to ${otherMode} theme` }).click();
            await expect(svg).toHaveCSS('background-color', alternate);
            await toolbar.getByRole('button', { name: `Switch to ${mode} theme` }).click();
            await expect(toolbar).toHaveAttribute('data-theme', id);
            await expect(svg).toHaveCSS('background-color', background);
            await toolbar.getByRole('button', { name: 'Diagram size' }).click();
            await expect(page.getByRole('group', { name: 'Diagram dimensions' })).toHaveAttribute('data-theme', id);
        });
    }

    test('uses the selected theme for Markdown text, links and tables', async ({ page, request }) => {
        const path = 'smoke/theme-emphasis.md';
        const query = `path=${encodeURIComponent(path)}`;
        const saved = await request.put(`${workerApi()}/update?${query}`, {
            multipart: { file: {
                name: 'theme-emphasis.md',
                mimeType: 'text/markdown',
                buffer: Buffer.from([
                    'Plain text, **bold text**, *italic text*, and a [document](../welcome.md).', '',
                    '| Project | Budget |', '| --- | ---: |', '| Network | 42 000 € |',
                ].join('\n')),
            } },
        });
        expect(saved.ok()).toBeTruthy();

        try {
            await open(page, path);
            const paragraph = page.locator('.configured-markdown-container p').filter({ hasText: 'Plain text' });
            await expect(paragraph).toBeVisible({ timeout: TIMEOUT });
            const bold = paragraph.locator('strong');
            const italic = paragraph.locator('em');
            await expect(bold).toHaveCSS('font-weight', '700');
            await expect(italic).toHaveCSS('font-style', 'italic');

            await chooseTheme(page, 'Dark');
            await expect(bold).toHaveCSS('color', 'rgb(147, 197, 253)');
            await expect(italic).toHaveCSS('color', 'rgb(134, 239, 172)');

            for (const label of ['Pro dark', 'Pro light']) {
                await chooseTheme(page, label);
                const paper = await backgroundColor(page);
                const link = paragraph.getByRole('link', { name: 'document' });
                await expect(link).toHaveCSS('text-decoration-line', 'underline');
                const ink = await paragraph.evaluate(el => getComputedStyle(el).color);
                expect(contrast(ink, paper)).toBeGreaterThanOrEqual(7);
                expect(contrast(await link.evaluate(el => getComputedStyle(el).color), paper)).toBeGreaterThanOrEqual(4.5);
                await expect(bold).toHaveCSS('color', ink);
                await expect(italic).toHaveCSS('color', ink);
                const budget = page.getByRole('cell', { name: '42 000 €' });
                await expect(budget).toHaveCSS('text-align', 'right');
                expect(await budget.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart))).toBeGreaterThanOrEqual(6);
            }
        } finally {
            await request.delete(`${workerApi()}/delete?${query}`);
        }
    });
});
