import { test, expect, showMarkdownEditor, type Page } from '../harness';

const TIMEOUT = 10000;

/**
 * E2E Test: the file-search query language
 *
 * Three moving parts have to agree for a search to work — the Go matching engine in worker,
 * the `GET /search?path&query` contract, and the React search box — and no other test crosses all
 * three. The fixtures in `e2e/data/files-template/search/` are built for this: `alpha-beta.md` holds
 * the two words on *different lines*, which is exactly what the old per-line matching could not find.
 */

const searchDialog = (page: Page) => page.getByRole('dialog', { name: 'Search files', exact: true });
const searchBox = (page: Page) => searchDialog(page).getByRole('textbox', { name: 'Search', exact: true });

const openSearch = async (page: Page) => {
    await page.keyboard.press('Control+Shift+F');
    const box = searchBox(page);
    await expect(box).toBeFocused();
    return box;
};

const search = async (page: Page, query: string) => {
    const box = await openSearch(page);
    await box.fill(query);
    await box.press('Enter');
    await expect(searchDialog(page)).toBeHidden();
};

test('file search: query language end to end', async ({ page }) => {
    page.on('pageerror', err => console.log(`BROWSER ERROR: ${err.message}`));

    await page.goto('search');
    await expect(page).toHaveURL(/search/);
    await expect(page.getByTestId('browser-item-search/alpha-beta.md')).toBeVisible({ timeout: TIMEOUT });

    // The results open as a panel on the central area's stack, over the folder listing.
    const panel = page.getByTestId('central-panel-file-search-results');
    const rows = panel.locator('.ant-table-tbody tr.ant-table-row');

    // 1. Two words, ANDed at document level: only the file holding both matches, even though they
    //    never share a line.
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const searchItem = page.getByRole('menuitem', { name: /^Search\b/ });
    await expect(searchItem).toContainText('Ctrl+Shift+F');
    await expect(searchItem).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+F Meta+Shift+F');
    await searchItem.click();
    await expect(searchBox(page)).toBeFocused();
    await searchBox(page).fill('alpha beta');
    await searchDialog(page).getByRole('button', { name: 'Search', exact: true }).click();
    await expect(searchDialog(page)).toBeHidden();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('alpha-beta.md');

    // …and each matched line is shown with the hit marked, from the ranges the server computed.
    const marks = rows.first().locator('mark');
    await expect(marks).toHaveCount(2);
    await expect(marks.first()).toHaveText('alpha');
    await expect(marks.last()).toHaveText('beta');

    // 2. A bare word ignores case; the same text as a phrase does not.
    await search(page, 'ALPHA');
    await expect(rows).toHaveCount(2);
    await search(page, '"ALPHA"');
    await expect(rows).toHaveCount(0);

    // 3. A regex term, and the negation that removes one of its hits.
    await search(page, '/\\balpha\\b/');
    await expect(rows).toHaveCount(2);
    await search(page, 'alpha -beta');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('alpha-only.md');

    // 4. A file is findable by its name, which plain content search could never do.
    await search(page, 'alpha-only');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('alpha-only.md');

    // 5. A regex that does not compile is refused, and the box says so instead of going silent.
    const box = await openSearch(page);
    await box.fill('/[/');
    await box.press('Enter');
    await expect(searchDialog(page).getByRole('alert')).toBeVisible({ timeout: TIMEOUT });
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('search-error-icon')).toBeVisible();

    // Clearing the box resets both the error and the result panel.
    await searchDialog(page).getByRole('button', { name: 'Clear search' }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('search-help-icon')).toBeVisible();
    await expect(box).toHaveAttribute('aria-invalid', 'false');
    await box.press('Escape');
    await expect(searchDialog(page)).toBeHidden();
    await expect(page.getByTestId('browser-item-search/alpha-beta.md')).toBeVisible();
    await expect(page.getByTestId('browser-item-search/alpha-only.md')).toBeVisible();

    // 7. The result panel carries the stack's floating cross, and takes the query with it when
    //    clicked.
    const closeSearch = page.getByTestId('central-panel-file-search-results-close');
    await expect(closeSearch).toHaveCount(0);
    await search(page, 'alpha');
    await expect(rows).toHaveCount(2);
    await expect(closeSearch).toBeVisible();

    await closeSearch.click();
    await expect(panel).toHaveCount(0);
    await expect(await openSearch(page)).toHaveValue('');
    await box.press('Escape');
    await expect(searchDialog(page)).toBeHidden();
    await expect(page.getByTestId('browser-item-search/alpha-beta.md')).toBeVisible();
});

test('opens search from the document editor and restores focus on Escape', async ({ page }) => {
    await page.goto('search/alpha-beta.md');
    await showMarkdownEditor(page);
    const editor = page.locator('[data-split-part="source"] .cm-content');
    await editor.focus();
    await expect(editor).toBeFocused();

    const box = await openSearch(page);
    await box.fill('alpha');
    await box.press('Escape');
    await expect(searchDialog(page)).toBeHidden();
    await expect(editor).toBeFocused();
    await expect(await openSearch(page)).toHaveValue('alpha');
});
