import { KIAO_THEMES } from '../../../reference/kiao-style/src/themes/index';
import { test, expect, APIRequestContext, Page, resetViewState, workerApi } from '../harness';

const SOURCES = 'kiao-user-config/decisions.json';
const CONSTRAINTS = 'kiao-user-config/constraints.json';
const PRINCIPLES = 'kiao-user-config/principles.json';
const ROOT = 'smoke/architecture';
const FOLDER = `${ROOT}/decisions`;
const RULES = `${ROOT}/two constraints.md`;
const GUIDE = `${ROOT}/guide.md`;
const FILE = `${FOLDER}/10-design (review).md`;

const write = async (request: APIRequestContext, path: string, content: string) => {
    const response = await request.put(`${workerApi()}/update?path=${encodeURIComponent(path)}`, {
        multipart: {
            file: { name: path.split('/').pop()!, mimeType: 'text/plain', buffer: Buffer.from(content) },
        },
    });
    expect(response.ok(), `writing ${path}`).toBeTruthy();
};

const decisionText = (id: string, date: string, status = 'accepted') => `---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "${status}"
${date ? `date: "${date}"\n` : ''}tags: [design]
---

# Decision ${id}

## Context and Problem Statement

The decision needs a readable record.

## Considered Options

* Keep a Markdown record.

## Decision Outcome

Chosen option: "Keep a Markdown record", because the record can be opened from the panel.
`;

const open = async (page: Page, column: 'left' | 'center' = 'center') => {
    const response = await fetch(`${workerApi()}/config/dashboard-view-state.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            version: 1,
            global: {
                toolBars: {
                    placement: { decisions: column, conversations: 'right' },
                    selected: { [column]: 'decisions', right: 'conversations' },
                    off: column === 'left' ? [] : ['left', 'right'],
                    width: { left: 400, right: 350 },
                },
            },
            folders: {},
            files: {},
        }),
    });
    expect(response.ok, 'seeding the layout').toBeTruthy();
    await page.goto(column === 'left' ? 'templates/Document.temp.md' : 'welcome.md');
    await page.getByTestId(`tool-bar-${column}`).getByRole('tab', { name: 'Architecture', exact: true }).click();
    await expect(page.getByTestId('architecture-panel')).toBeVisible();
    await expect(page.getByTestId('architecture-row')).toHaveCount(3);
};

test.beforeEach(async ({ request }) => {
    await write(request, CONSTRAINTS, JSON.stringify([{ path: RULES }]));
    await write(request, PRINCIPLES, JSON.stringify([{ path: GUIDE }]));
    await write(request, RULES, `---
document:
  status: DRAFT
status: active
scope: project
---

# Global constraints

## Test group

### C-001 — A first rule

A statement.

### C-002 — Design (review)

A second statement.
`);
    await write(request, GUIDE, `---
status: proposed
scope: project
---

# Test register

## Test group

### P-01 — A sample

Example design text.

### P-02 — Another sample

Other text.
`);
    await write(request, SOURCES, JSON.stringify([{ path: FOLDER, name: 'Architecture' }]));
    await write(request, `${FOLDER}/1.md`, decisionText('1', '2026-01-01'));
    await write(request, FILE, decisionText('10', '2026-02-01'));
    await write(request, `${FOLDER}/2.md`, decisionText('2', ''));
});

test.afterEach(async ({ request }) => {
    await resetViewState();
    for (const path of [SOURCES, CONSTRAINTS, PRINCIPLES, ROOT]) {
        const response = await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(path)}`);
        expect(response.ok(), `removing ${path}`).toBeTruthy();
    }
});

test('sorts by date and numeric ID in both directions', async ({ page }) => {
    await open(page);
    const panel = page.getByTestId('architecture-panel');
    const ids = panel.getByTestId('architecture-row').locator('td:nth-child(2)');
    const date = panel.getByRole('columnheader', { name: 'Date', exact: true });
    const id = panel.getByRole('columnheader', { name: 'ID', exact: true });

    await expect(ids).toHaveText(['10', '1', '2']);
    await expect(date).toHaveAttribute('aria-sort', 'descending');
    await panel.getByRole('button', { name: 'Date' }).click();
    await expect(ids).toHaveText(['1', '10', '2']);
    await expect(date).toHaveAttribute('aria-sort', 'ascending');
    await panel.getByRole('button', { name: 'Date' }).click();
    await expect(ids).toHaveText(['10', '1', '2']);

    const byId = panel.getByRole('button', { name: 'ID' });
    await byId.focus();
    await page.keyboard.press('Enter');
    await expect(ids).toHaveText(['1', '2', '10']);
    await expect(id).toHaveAttribute('aria-sort', 'ascending');
    await expect(date).not.toHaveAttribute('aria-sort');
    await byId.press('Space');
    await expect(ids).toHaveText(['10', '2', '1']);
    await expect(id).toHaveAttribute('aria-sort', 'descending');

    await panel.getByRole('textbox', { name: 'Filter architecture records' }).fill('design');
    await expect(ids).toHaveText(['10', '2', '1']);
    await panel.getByRole('button', { name: 'Date' }).click();
    await expect(ids).toHaveText(['1', '10', '2']);
});

test('filters MADR status independently from document status and opens the record', async ({ page }) => {
    await open(page);
    const panel = page.getByTestId('architecture-panel');
    const filter = panel.getByRole('textbox', { name: 'Filter architecture records' });
    await filter.fill('draft');
    await expect(panel.getByTestId('architecture-row')).toHaveCount(0);
    await filter.fill('accepted design architecture');
    await expect(panel.getByTestId('architecture-row')).toHaveCount(3);
    await panel.getByRole('link', { name: 'Decision 10', exact: true }).click();
    await expect(page.locator('.configured-markdown-container').getByRole('heading', { name: 'Decision 10', exact: true }))
        .toBeVisible();
});

test('keeps the four columns readable in a narrow Architecture panel', async ({ page, request }) => {
    const status = 'partially superseded by ADR-00016 (client authorization)';
    await write(request, FILE, decisionText('10', '2026-02-01', status));
    await open(page, 'left');

    const panel = page.getByTestId('architecture-panel');
    const headers = panel.getByRole('columnheader');
    await expect(headers).toHaveText(['Date', 'ID', 'Decision', 'Status']);
    const cells = panel.getByTestId('architecture-row').first().getByRole('cell');
    await expect(cells).toHaveText(['2026-02-01', '10', 'Decision 10', status]);

    const textElements = headers.or(cells).or(panel.getByRole('button', { name: /^(Date|ID)$/ }))
        .or(panel.getByRole('textbox', { name: 'Filter architecture records' }));
    const sizes = await textElements.evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).fontSize)));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);

    const statusBox = (await cells.last().boundingBox())!;
    const dateBox = (await cells.first().boundingBox())!;
    expect(statusBox.width).toBeLessThanOrEqual(144);
    expect(statusBox.height).toBeGreaterThan((await headers.last().boundingBox())!.height);
    expect(statusBox.x + statusBox.width - dateBox.x).toBeLessThanOrEqual((await panel.boundingBox())!.width);
});

test('drags a decision file into a file field and a conversation', async ({ page }) => {
    await open(page, 'left');
    const row = page.getByTestId('architecture-row').filter({ has: page.getByRole('link', { name: 'Decision 10', exact: true }) });
    await expect(row).toHaveAttribute('draggable', 'true');

    const field = page.getByTestId('template-file-doc');
    await expect(field).toBeVisible();
    await row.dragTo(field, { sourcePosition: { x: 10, y: 10 } });
    await expect(field).toHaveValue(`/${FILE}`);

    const composer = page.locator('.chat-textarea');
    await expect(composer).toBeVisible();
    await row.getByRole('link').dragTo(composer);
    await expect(composer).toHaveValue('[10-design (review).md](/smoke/architecture/decisions/10-design%20%28review%29.md)');
});

test('keeps the header fixed and opaque in every theme while scrolling', async ({ page, request }) => {
    await open(page);
    for (let id = 11; id <= 50; id++) {
        await write(request, `${FOLDER}/${id}.md`, decisionText(String(id), '2026-03-01'));
    }
    const panel = page.getByTestId('architecture-panel');
    await panel.getByRole('button', { name: 'Read the sources again' }).click();
    await expect(panel.getByTestId('architecture-row')).toHaveCount(43);

    const headers = panel.getByRole('columnheader');
    const initialTop = (await headers.first().boundingBox())!.y;
    const scroller = panel.locator('table').locator('..');
    await scroller.evaluate(element => { element.scrollTop = 250; });
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(250);
    expect(Math.abs((await headers.first().boundingBox())!.y - initialTop)).toBeLessThan(1);
    expect((await panel.getByTestId('architecture-row').first().boundingBox())!.y).toBeLessThan(initialTop);

    for (const { id: theme } of KIAO_THEMES) {
        await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
        const background = await panel.locator('thead').evaluate(element => getComputedStyle(element).backgroundColor);
        expect(background).not.toBe('rgba(0, 0, 0, 0)');
        for (const header of await headers.all()) {
            await expect(header).toHaveCSS('background-color', background);
            await expect(header).toHaveCSS('position', 'sticky');
        }
    }
});

test('opens a saved Decisions panel and creates a missing source list on first use', async ({ page, request }) => {
    await page.route('**/api/files/config/dashboard.json', route => route.fulfill({
        json: { plugins: ['markdown-edit', 'decisions'] },
    }));
    const url = `${workerApi()}/getFile?path=${encodeURIComponent(PRINCIPLES)}`;
    const removed = await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(PRINCIPLES)}`);
    expect(removed.ok()).toBeTruthy();
    await open(page, 'left');
    const panel = page.getByTestId('tool-bar-left').getByTestId('architecture-panel');
    await panel.getByRole('tab', { name: 'Principles' }).click();
    await expect(panel.getByText(/Add a source for principles/)).toBeVisible();
    await panel.getByRole('button', { name: 'Architecture sources' }).click();
    const dialog = page.getByRole('dialog', { name: 'Architecture sources' });
    const input = dialog.getByRole('textbox', { name: 'New source path' });
    await input.fill(GUIDE);
    await input.press('Enter');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel.getByRole('link')).toHaveText(['A sample', 'Another sample']);
    await expect.poll(async () => (await request.get(url)).status()).toBe(200);
    expect(await (await request.get(url)).json()).toEqual([{ path: GUIDE }]);
});

test('applies one filter across registers and opens the matching heading', async ({ page }) => {
    await open(page);
    const panel = page.getByTestId('architecture-panel');
    const filter = panel.getByRole('textbox', { name: 'Filter architecture records' });
    await filter.fill('design');
    await expect(panel.getByRole('link')).toHaveCount(3);

    await panel.getByRole('tab', { name: 'Constraints' }).click();
    await expect(panel.getByRole('columnheader')).toHaveText(['Date', 'ID', 'Constraint', 'Status']);
    await expect(panel.getByRole('cell')).toHaveText(['', 'C-002', 'Design (review)', 'active']);

    await panel.getByRole('tab', { name: 'Principles' }).click();
    await expect(panel.getByRole('columnheader')).toHaveText(['Date', 'ID', 'Principle', 'Status']);
    await expect(panel.getByRole('cell')).toHaveText(['', 'P-01', 'A sample', 'proposed']);
    await expect(filter).toHaveValue('design');
    await filter.fill('P-02');
    await expect(panel.getByRole('link')).toHaveText('Another sample');
    await panel.getByRole('tab', { name: 'Decisions' }).click();
    await expect(panel.getByText('No decisions match the filter.')).toBeVisible();

    await filter.clear();
    await panel.getByRole('tab', { name: 'Constraints' }).click();
    await expect(panel.getByRole('link')).toHaveCount(2);
    await panel.getByRole('link', { name: 'Design (review)' }).click();
    await expect(page).toHaveURL(/two%20constraints.md#text=C%2D002/);
    await expect.poll(() => page.evaluate(() => Array.from(CSS.highlights.get('dashboard-passage') ?? [], range => range.toString())))
        .toContain('C-002 — Design (review)');
});

test('manages each source list from Architecture and keeps edits across tab changes', async ({ page, request }) => {
    await write(request, CONSTRAINTS, '[]');
    await write(request, PRINCIPLES, '[]');
    await open(page, 'left');
    const panel = page.getByTestId('architecture-panel');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'User manual' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /(Architecture|Decision) sources/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await panel.getByRole('tab', { name: 'Constraints' }).click();
    await expect(panel.getByText(/Add a source for constraints/)).toBeVisible();
    const openSources = panel.getByRole('button', { name: 'Architecture sources' });
    await openSources.click();
    const dialog = page.getByTestId('tool-bar-left').getByRole('dialog', { name: 'Architecture sources' });
    const newPath = dialog.getByRole('textbox', { name: 'New source path' });
    await expect(dialog.getByRole('tab', { name: 'Constraints' })).toHaveAttribute('aria-selected', 'true');
    await newPath.fill('/' + RULES);
    await newPath.press('Enter');
    await dialog.getByRole('button', { name: 'two constraints.md' }).click();
    await dialog.getByRole('textbox', { name: 'Source name' }).fill('Rules');
    await dialog.getByRole('tab', { name: 'Decisions' }).click();
    await newPath.fill(ROOT + '/other');
    await dialog.getByRole('button', { name: 'Add source' }).click();
    await dialog.getByRole('tab', { name: 'Principles' }).click();
    await newPath.fill(GUIDE);
    await dialog.getByRole('button', { name: 'Add source' }).click();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel.getByRole('link')).toHaveText(['A sample', 'Another sample']);

    const read = async (path: string) => (await request.get(`${workerApi()}/getFile?path=${encodeURIComponent(path)}`)).json();
    await expect.poll(() => read(CONSTRAINTS)).toEqual([{ path: RULES, name: 'Rules' }]);
    await expect.poll(() => read(PRINCIPLES)).toEqual([{ path: GUIDE }]);
    await expect.poll(() => read(SOURCES)).toEqual([{ path: FOLDER, name: 'Architecture' }, { path: ROOT + '/other' }]);

    await panel.getByRole('tab', { name: 'Constraints' }).click();
    await expect(panel.getByRole('link')).toHaveCount(2);
    await openSources.click();
    await dialog.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Remove source' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => read(CONSTRAINTS)).toEqual([]);
    await expect.poll(() => read(PRINCIPLES)).toEqual([{ path: GUIDE }]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel.getByText(/Add a source for constraints/)).toBeVisible();
});

test('keeps readable sources available and retries an unavailable register', async ({ page, request }) => {
    const other = `${ROOT}/unavailable.md`;
    await write(request, CONSTRAINTS, JSON.stringify([{ path: RULES }, { path: other }]));
    await open(page);
    const panel = page.getByTestId('architecture-panel');
    await panel.getByRole('tab', { name: 'Constraints' }).click();
    await expect(panel.getByText(/Could not read .*unavailable.md/)).toBeVisible();
    await expect(panel.getByRole('link')).toHaveCount(2);
    await write(request, other, '# Rules\n\n### C-003 — Third rule\n');
    await panel.getByRole('button', { name: 'Try again' }).click();
    await expect(panel.getByRole('link')).toHaveCount(3);
    await expect(panel.getByText(/Could not read/)).toHaveCount(0);
});

test('guards an unreadable list and accepts a dropped register after repair', async ({ page, request }) => {
    await write(request, PRINCIPLES, '[');
    await open(page);
    const panel = page.getByTestId('architecture-panel');
    await panel.getByRole('tab', { name: 'Principles' }).click();
    await expect(panel.getByText(/Could not read .*principles.json/)).toBeVisible();
    const button = panel.getByRole('button', { name: 'Architecture sources' });
    await button.hover();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('Architecture sources');
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Architecture sources' });
    await expect(dialog.getByText(/Could not read .*principles.json/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add source' })).toHaveCount(0);

    await write(request, PRINCIPLES, '[]');
    await dialog.getByRole('button', { name: 'Try again' }).click();
    const input = dialog.getByRole('textbox', { name: 'New source path' });
    await expect(input).toBeVisible();
    await input.focus();
    await expect(input).toHaveAttribute('required');
    const tooltip = page.getByRole('tooltip').filter({ hasText: 'New source path' });
    await expect(tooltip.locator('strong')).toHaveText('New source path');
    await expect(tooltip).toHaveText('New source path *');
    await expect(dialog.locator('[title]')).toHaveCount(0);

    const dataTransfer = await page.evaluateHandle(path => {
        const data = new DataTransfer();
        data.setData('application/x-kiao-paths', JSON.stringify([path]));
        data.setData('application/x-kiao-folders', '[]');
        return data;
    }, GUIDE);
    await input.dispatchEvent('drop', { dataTransfer });
    await expect(dialog.getByText(GUIDE, { exact: true })).toBeVisible();
    await input.fill('/' + GUIDE);
    await expect(dialog.getByRole('alert')).toHaveText('This source is already listed.');
    await expect(dialog.getByRole('button', { name: 'Add source' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel.getByRole('link')).toHaveText(['A sample', 'Another sample']);
});
