import { test, expect, workerApi, type Page, type APIRequestContext } from '../harness';

const FILE = 'smoke/pdf-page-breaks.md';

const DOCUMENT = [
    '# Sorties',
    '',
    'Chaque tableau suit la page.',
    '',
    '## Hiver',
    '',
    '| Date | Lieu |',
    '| --- | --- |',
    '| 12/12 | Lyon |',
    '| 19/12 | Grenoble |',
    '',
].join('\n');

async function write(request: APIRequestContext, path: string, content: string) {
    const response = await request.put(`${workerApi()}/update?path=${encodeURIComponent(path)}`, {
        multipart: { file: { name: path.split('/').pop()!, mimeType: 'text/plain', buffer: Buffer.from(content) } },
    });
    expect(response.ok()).toBeTruthy();
}

async function openExportDialog(page: Page) {
    // The previous dialog's close animation still holds its Export button for a moment.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('export-theme-group').getByRole('radio', { name: 'Default', exact: true })).toBeVisible();
    return dialog;
}

async function exportPdf(page: Page, pageBreak: 'split' | 'keep') {
    const dialog = await openExportDialog(page);
    if (pageBreak === 'keep') {
        await dialog.getByRole('checkbox', { name: 'Prevent tables from breaking across pages' }).check();
    }
    const popupReady = page.waitForEvent('popup');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const popup = await popupReady;
    await popup.waitForLoadState('domcontentloaded');
    return popup;
}

test.beforeEach(async ({ page, request }) => {
    await write(request, FILE, DOCUMENT);
    await page.goto(FILE);
    await expect(page.locator('.configured-markdown-container')).toBeVisible();
});

test.afterEach(async ({ request }) => {
    await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(FILE)}`);
});

test('a table follows the paper by default, and the dialog can hold it whole', async ({ page }) => {
    const split = await exportPdf(page, 'split');
    await expect(split.locator('table')).toHaveCSS('break-inside', 'auto');
    // The section carrying the table breaks with it instead of pushing it down.
    await expect(split.locator('.pdf-section:has(table)').first()).toHaveCSS('break-inside', 'auto');
    await split.close();

    const kept = await exportPdf(page, 'keep');
    await expect(kept.locator('table')).toHaveCSS('break-inside', 'avoid');
    await expect(kept.locator('.pdf-section').first()).toHaveCSS('break-inside', 'avoid');
    await kept.close();
});
