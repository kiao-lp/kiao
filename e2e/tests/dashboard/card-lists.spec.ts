import { expect, test, type Locator, type Page } from '../harness';

async function checkMenus(page: Page, card: Locator, rowAction: string) {
    const box = (await card.boundingBox())!;
    const more = card.getByRole('button', { name: 'More actions' });
    const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: rowAction, exact: true }) });
    const x = box.x + 68, y = box.y + 16;
    await page.mouse.click(x, y, { button: 'right' });
    await expect(menu).toBeVisible();
    const actions = await menu.getByRole('menuitem').allTextContents();
    const distance = async (left: number, top: number) => {
        const bounds = await menu.boundingBox();
        return bounds && bounds.width > 20 && bounds.height > 20
            ? Math.max(Math.abs(bounds.x - left), Math.abs(bounds.y - top)) : Infinity;
    };
    await expect.poll(() => distance(x, y)).toBeLessThan(4);
    await page.mouse.click(x + 240, y + 2, { button: 'right' });
    await expect.poll(() => distance(x + 240, y + 2)).toBeLessThan(4);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await more.click();
    await expect(menu).toBeVisible();
    expect(await menu.getByRole('menuitem').allTextContents()).toEqual(actions);
    const button = (await more.boundingBox())!;
    await expect.poll(async () => {
        const bounds = await menu.boundingBox();
        return bounds ? Math.max(Math.abs(bounds.x + bounds.width - button.x - button.width),
            Math.abs(bounds.y - button.y - button.height)) : Infinity;
    }).toBeLessThan(4);
    await page.mouse.click(x, y, { button: 'right' });
    await expect(menu).toHaveCount(1);
    await expect.poll(() => distance(x, y)).toBeLessThan(4);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
}

test('uses matching full-width cards and anchors the two row menus at their triggers', async ({ page }) => {
    const agents = ['Reviewer', 'Writer'].map(name => ({ id: 'id-' + name, name, harnesses: ['claude'],
        revision: 1, createdAt: '', updatedAt: '' }));
    await page.route('**/api/agentic/agents', route => route.fulfill({ json: { agents } }));
    const entries = ['Report key', 'Build key'].map((name, index) => ({ id: name, name, fields: [{ name: 'secret', label: 'Value' }],
        hasSecret: index === 0, tested: false, test: 'fixture' }));
    await page.route('**/credentials', route => route.fulfill({ json: { entries, templates: [], procedures: {} } }));
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto('welcome.md');

    const measurements = [];
    for (const [panelName, listName, firstName, rowAction] of [
        ['Agentic resources', 'agents', 'Reviewer', 'Edit resource'], ['Credential Store', 'Credentials', 'Report key', 'Test connection'],
    ]) {
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: new RegExp(panelName + '…$') }).click();
        const panel = page.getByRole('dialog', { name: panelName, exact: true });
        const list = panel.getByRole('list', { name: listName, exact: true });
        const card = list.getByRole('region', { name: firstName, exact: true });
        await expect(card).toBeVisible();
        const listBox = (await list.boundingBox())!;
        const first = (await card.boundingBox())!, second = (await list.getByRole('listitem').nth(1).boundingBox())!;
        expect(first.x).toBeCloseTo(listBox.x, 0);
        expect(first.width).toBeCloseTo(listBox.width, 0);
        expect(second.y - first.y - first.height).toBeCloseTo(6, 0);
        measurements.push({
            x: first.x, width: first.width,
            border: await card.evaluate(el => {
                const s = getComputedStyle(el);
                return [s.padding, s.borderStyle, s.borderWidth, s.borderColor, s.borderRadius];
            }),
            type: await card.getByText(firstName, { exact: true }).evaluate(el => {
                const s = getComputedStyle(el);
                return [s.fontFamily, s.fontSize, s.lineHeight, s.fontWeight];
            }),
        });
        await checkMenus(page, card, rowAction);
        await card.getByRole('button', { name: firstName, exact: true }).press('Shift+F10');
        await expect(page.getByRole('menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toBeHidden();
        await expect(card.getByRole('button', { name: 'More actions' })).toBeFocused();
        if (panelName === 'Credential Store') {
            const unconfigured = list.getByRole('region', { name: 'Build key', exact: true });
            await unconfigured.getByRole('button', { name: 'More actions' }).click();
            await page.getByRole('menuitem', { name: 'Show details' }).click();
            await expect(unconfigured.getByRole('button', { name: 'Build key', exact: true })).toHaveAttribute('aria-expanded', 'true');
            const input = unconfigured.getByLabel('Value', { exact: true });
            await input.click({ button: 'right' });
            await expect(unconfigured.getByRole('button', { name: 'More actions' })).toHaveAttribute('aria-expanded', 'false');
            await page.keyboard.press('Escape');
        }

        await page.setViewportSize({ width: 390, height: 750 });
        await card.getByRole('button', { name: 'More actions' }).click();
        const narrowMenu = page.getByRole('menu');
        await expect(narrowMenu).toBeVisible();
        const bounds = (await narrowMenu.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(391);
        await page.keyboard.press('Escape');
        await panel.getByRole('button', { name: 'Close', exact: true }).click();
        await page.setViewportSize({ width: 1280, height: 760 });
    }
    expect(measurements[0].border).toEqual(['8px 10px', 'solid', '1px', expect.any(String), '6px']);
    expect(measurements[0].type[3]).toBe('500');
    expect(measurements[1]).toEqual(measurements[0]);
});
