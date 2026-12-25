import type { Route } from '@playwright/test';
import { expect, fileUrl, test, workerApi, type APIRequestContext, type Locator, type Page } from '../harness';

const catalogue = 'kiao-user-config/tags.json';
const bug = { label: 'bug', color: '#e66767' };
const ui = { label: 'ui', color: '#3987e5' };

const catalogueRequest = (endpoint: string) => (url: URL) =>
    url.pathname.endsWith(`/${endpoint}`) && url.searchParams.get('path') === catalogue;

const seedCatalogue = async (request: APIRequestContext) => {
    const response = await request.put(`${workerApi()}/update?path=${encodeURIComponent(catalogue)}`, {
        multipart: { file: {
            name: 'tags.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([bug, ui])),
        } },
    });
    expect(response.ok()).toBe(true);
};

const readCatalogue = async (request: APIRequestContext) => {
    const response = await request.get(fileUrl(catalogue));
    return response.ok() ? response.json() : undefined;
};

const openCatalogue = async (page: Page) => {
    await page.goto('welcome.md');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const tags = page.getByRole('menuitem', { name: 'Tags…', exact: true });
    await expect(tags).toBeVisible();
    await tags.click();
    return page.getByTestId('tags-panel');
};

const expectHelp = async (page: Page, control: Locator, title: string, trigger: 'focus' | 'hover' = 'focus') => {
    await control[trigger]();
    const tooltip = page.getByRole('tooltip').filter({ has: page.getByText(title, { exact: true }) });
    await expect(tooltip.locator('strong').first()).toHaveText(title);
    await expect(page.getByRole('tooltip')).toHaveCount(1);
    expect(await control.evaluate(element => !!element.closest('[title]') || !!element.querySelector('[title]'))).toBe(false);
};

test.describe('tag catalogue', () => {
    const removeCatalogue = async ({ request }: { request: APIRequestContext }) => {
        await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(catalogue)}`);
    };
    test.beforeEach(removeCatalogue);
    test.afterEach(removeCatalogue);

    test('recovers from read and save failures with the local changes intact', async ({ page, request }) => {
        await page.route(catalogueRequest('getFile'), route => route.fulfill({ status: 503 }), { times: 1 });
        const panel = await openCatalogue(page);
        const add = panel.getByRole('button', { name: 'Add tag' });
        await expect(panel.getByRole('alert')).toContainText('Could not load tags');
        await expect(panel.getByText('No tags yet.')).toBeHidden();
        const input = panel.getByRole('textbox', { name: 'New tag' });
        await input.fill('triage');
        await input.press('Enter');
        await expect(add).toBeDisabled();
        await expect(input).toHaveValue('triage');

        await panel.getByRole('button', { name: 'Try again' }).click();
        await expect(panel.getByText('No tags yet.')).toBeVisible();
        await expect(add).toBeEnabled();
        await expectHelp(page, add, 'Add tag');

        await page.route(catalogueRequest('update'), route => route.fulfill({ status: 503 }), { times: 1 });
        await add.click();
        const tag = panel.getByRole('textbox', { name: 'Name of triage' });
        await expect(panel.getByRole('alert')).toContainText('Could not save tags');
        await expect(tag).toHaveValue('triage');
        expect(await readCatalogue(request)).toBeUndefined();

        await panel.getByRole('button', { name: 'Try again' }).click();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect.poll(() => readCatalogue(request)).toEqual([{ label: 'triage', color: ui.color }]);
        await expect(tag).toHaveValue('triage');
    });

    test('keeps rows editable during refresh and reports duplicate names in their field', async ({ page, request }) => {
        await seedCatalogue(request);
        const panel = await openCatalogue(page);
        await page.setViewportSize({ width: 480, height: 720 });
        const rename = panel.getByRole('textbox', { name: 'Name of ui' });
        const refresh = page.getByRole('button', { name: 'Refresh tags' });
        const colour = panel.getByRole('button', { name: 'Colour of ui' });
        const remove = panel.getByRole('button', { name: 'Delete ui' });
        const grip = panel.getByRole('button', { name: 'Move bug' });
        await expectHelp(page, refresh, 'Refresh tags', 'hover');
        await page.mouse.move(0, 0);
        await expectHelp(page, rename, 'Rename tag');
        await expectHelp(page, colour, 'Tag colour');
        await expectHelp(page, remove, 'Delete tag');

        let capture!: (route: Route) => void;
        const requested = new Promise<Route>(resolve => { capture = resolve; });
        await page.route(catalogueRequest('getFile'), capture, { times: 1 });
        await refresh.click();
        const pending = await requested;
        const snapshot = await pending.fetch();
        await expect(refresh).toHaveAttribute('aria-busy', 'true');
        await expect(refresh).toBeDisabled();
        await expect(rename).toBeEditable();
        await expect(panel.getByRole('status', { name: 'Loading tags' })).toBeHidden();

        await rename.fill('  BUG  ');
        await rename.press('Enter');
        await expect(rename).toBeFocused();
        await expect(rename).toHaveValue('  BUG  ');
        await expect(rename).toHaveAttribute('aria-invalid', 'true');
        await expect(rename).toHaveAccessibleDescription(/A tag with this name already exists/);

        await grip.focus();
        await grip.press('ArrowDown');
        await expect(grip).toBeFocused();
        await expect(rename).toHaveValue('  BUG  ');
        await rename.fill('  needs   review  ');
        await rename.press('Enter');
        await expect(panel.getByRole('textbox', { name: 'Name of needs review' })).toHaveValue('needs review');
        await expect(panel.getByRole('alert')).toHaveCount(0);

        await pending.fulfill({ response: snapshot });
        await expect(refresh).toHaveAttribute('aria-busy', 'false');
        const changedColour = panel.getByRole('button', { name: 'Colour of needs review' });
        await changedColour.press('Enter');
        await expect(changedColour).toHaveAttribute('aria-expanded', 'true');
        await page.locator('.ant-color-picker-presets-color:visible').nth(2).click();
        await expect.poll(() => readCatalogue(request)).toEqual([{ label: 'needs review', color: '#199e70' }, bug]);

        await page.route(catalogueRequest('getFile'), route => route.fulfill({ status: 503 }), { times: 1 });
        await refresh.click();
        await expect(panel.getByRole('alert')).toContainText('Could not load tags');
        await expect(panel.getByTestId('tag-row')).toHaveCount(2);
        await panel.getByRole('button', { name: 'Try again' }).click();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect(panel.getByTestId('tag-row').first().getByTestId('tag-label')).toHaveValue('needs review');
    });
});
