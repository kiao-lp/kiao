import { test, expect, fileUrl, workerApi, type APIRequestContext, type Locator, type Page } from '../harness';

const FILE = 'smoke/preview-table-columns.md';
const MARKDOWN = [
    '<div id="table-section"></div>',
    '',
    '| Name | Status | Description |',
    '| --- | --- | --- |',
    '| Example column | Ready | This description explains how we report lesson progress at the end of the week. |',
    '',
    '| Another table |',
    '| --- |',
    '| Another value |',
    '',
    '<table style="width: 200px"><colgroup><col width="160"><col width="40"></colgroup>',
    '<thead><tr><th colspan="2">HTML table</th></tr></thead>',
    '<tbody><tr><td>One</td><td>Two</td></tr></tbody></table>',
].join('\n');

async function writeFile(request: APIRequestContext, path: string, contents: string) {
    const updated = await request.put(`${workerApi()}/update?path=${encodeURIComponent(path)}`, {
        multipart: { file: { name: path.split('/').pop()!, mimeType: 'text/plain', buffer: Buffer.from(contents) } },
    });
    expect(updated.ok()).toBeTruthy();
}

const handleFor = (table: Locator, index: number) =>
    table.getByRole('button', { name: `Resize column ${index + 1}`, exact: true });

async function measure(table: Locator) {
    const layout = await table.evaluate((element: HTMLTableElement) => {
        const parent = element.parentElement!;
        const style = getComputedStyle(parent);
        const available = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
            gap: available - element.offsetWidth,
            width: element.getBoundingClientRect().width,
            columns: Array.from(element.rows[element.rows.length - 1].cells, cell => cell.getBoundingClientRect().width),
        };
    });
    expect(Math.abs(layout.gap), 'table fills its container').toBeLessThan(2);
    await expect(table.getByRole('button', { name: /^Resize column / })).toHaveCount(layout.columns.length - 1);
    return layout;
}

type Layout = Awaited<ReturnType<typeof measure>>;

function expectResize(before: Layout, after: Layout, index: number, delta: number) {
    expect(Math.abs(after.width - before.width), 'table width stays constant').toBeLessThan(2);
    before.columns.forEach((width, i) => {
        const change = i === index ? delta : i === before.columns.length - 1 ? -delta : 0;
        expect(Math.abs(after.columns[i] - width - change), `column ${i + 1}`).toBeLessThan(2);
    });
}

async function dragColumn(page: Page, table: Locator, index: number, delta: number) {
    const handle = handleFor(table, index);
    await handle.scrollIntoViewIfNeeded();
    const before = await measure(table);
    const target = (await handle.boundingBox())!;
    const x = await handle.evaluate(button => button.parentElement!.getBoundingClientRect().right);
    const y = target.y + target.height / 2;
    await page.mouse.move(x, y);
    expect(await handle.evaluate((button, point) => document.elementFromPoint(point.x, point.y) === button, { x, y })).toBe(true);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 6 });
    await page.mouse.up();
    return { before, after: await measure(table) };
}

async function checkDrag(page: Page, table: Locator, index: number, delta: number) {
    const { before, after } = await dragColumn(page, table, index, delta);
    expectResize(before, after, index, delta);
}

test('resizes preview columns against the last at reading zoom and resets on reload', async ({ page, request, context }) => {
    await writeFile(request, FILE, MARKDOWN);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 1000, height: 730 });
    await page.goto(FILE);
    const preview = page.locator('[data-split-part="preview"]');
    const tables = preview.getByRole('table');
    const first = tables.nth(0);
    const handle = handleFor(first, 0);
    await expect(tables).toHaveCount(3);
    expect(await handle.evaluate(button => getComputedStyle(button, '::before').content)).toBe('none');
    await expect(handle).not.toHaveAttribute('title');
    await handle.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Resize column 1' })).toContainText('last column');

    const zoom = page.getByRole('button', { name: 'Preview zoom' });
    await zoom.click();
    await page.getByRole('menuitem', { name: '150%', exact: true }).click();
    await expect(zoom).toHaveAttribute('aria-description', '150%');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const initial = await measure(first);
    await checkDrag(page, first, 0, -24);
    await checkDrag(page, first, 1, 36);
    await checkDrag(page, first, 0, 48);
    const resized = await measure(first);
    const header = (await first.getByRole('columnheader').first().boundingBox())!;
    expect(Math.abs(header.width - resized.columns[0])).toBeLessThan(2);

    const single = await measure(tables.nth(1));
    expect(single.columns).toHaveLength(1);
    await checkDrag(page, tables.nth(2), 0, 36);

    await preview.getByRole('button', { name: 'Copy HTML' }).click();
    await expect(preview.getByRole('button', { name: 'Copied!' })).toBeVisible();
    const copied = await page.evaluate(async () => {
        const [item] = await navigator.clipboard.read();
        return (await item.getType('text/html')).text();
    });
    expect(copied).toContain('Example column');
    expect(copied).toContain('<col width="160">');
    expect(copied).not.toMatch(/data-markdown-column-widths|markdown-column-resize/);

    await handle.press('ArrowLeft');
    expectResize(resized, await measure(first), 0, -24);
    await expect(handle).toHaveCSS('outline-style', 'solid');
    await handle.press('Enter');
    expect((await measure(first)).columns).toEqual(initial.columns);

    await handle.press('ArrowRight');
    expectResize(initial, await measure(first), 0, 24);
    expect(await (await request.get(fileUrl(FILE))).text()).toBe(MARKDOWN);
    await page.reload();
    await expect(handle).toBeVisible();
    expect((await measure(first)).columns).toEqual(initial.columns);

    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: /Theme/ }).hover();
    await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.setViewportSize({ width: 620, height: 730 });
    const narrow = await measure(first);
    await handle.press('ArrowLeft');
    expectResize(narrow, await measure(first), 0, -24);
    await expect(handle).toHaveCSS('outline-style', 'solid');
    await handle.dblclick();
    expect((await measure(first)).columns).toEqual(narrow.columns);
});

test('limits dragging at both ends and follows the available width after resizing', async ({ page, request }) => {
    const path = 'smoke/table-columns-limits.md';
    await writeFile(request, path, '| A | B | C |\n| --- | --- | --- |\n| | | |');
    await page.setViewportSize({ width: 1200, height: 730 });
    await page.goto(path);
    const table = page.locator('[data-split-part="preview"]').getByRole('table');
    const expanded = await dragColumn(page, table, 0, 1200);
    expectResize(expanded.before, expanded.after, 0, expanded.before.columns[2] - 48);
    await handleFor(table, 0).press('ArrowRight');
    expectResize(expanded.after, await measure(table), 0, 0);
    const contracted = await dragColumn(page, table, 0, -1200);
    expectResize(contracted.before, contracted.after, 0, 48 - contracted.before.columns[0]);
    await page.setViewportSize({ width: 640, height: 730 });
    const narrow = await measure(table);
    expect(narrow.width).toBeLessThan(contracted.after.width);
    await checkDrag(page, table, 1, 16);
});

const TABLE = '| Name | Details |\n| --- | --- |\n| Example | Results for the first test. |\n';

test('resizes a visual editor table without changing the Markdown', async ({ page, request }) => {
    const path = 'smoke/visual-table-columns.md';
    await writeFile(request, path, TABLE);
    await page.goto(path);
    await page.getByRole('button', { name: 'Visual editor', exact: true }).click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    const table = visual.getByRole('table');
    const handle = handleFor(table, 0);
    await expect(handle).toBeVisible();
    const initial = await measure(table);
    await checkDrag(page, table, 0, -32);
    expect(await (await request.get(fileUrl(path))).text()).toBe(TABLE);
    await handle.press('Enter');
    expect((await measure(table)).columns).toEqual(initial.columns);

    await table.getByText('Results for the first test.').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Verified.');
    await expect.poll(async () => (await request.get(fileUrl(path))).text()).toContain(
        '| Example | Results for the first test. Verified. |',
    );
    await expect(handle).toBeVisible();
});

const ARCHDIA = [
    '---', 'type: PLANTUML', '---',
    '@startuml', 'component "Example" as Example', '@enduml', '===',
    '---', 'type: DESCRIPTIONS', '---',
    '## Example', '', TABLE, '===',
    '---', 'type: LAYOUT', '---',
    JSON.stringify({ size: { width: 560, height: 200 }, positions: { Example: { x: 40, y: 40 } } }),
].join('\n');

const GRAPH = JSON.stringify({
    size: { width: 560, height: 200 },
    nodes: [{ id: 'Example', title: 'Example', values: {}, x: 40, y: 40, tooltip: TABLE }],
    edges: [],
    legend: {},
    algorithms: [],
});

test('keeps diagram tooltips open while resizing their tables', async ({ page, request }) => {
    const path = 'smoke/diagram-table-columns.md';
    const markdown = ['```archdia', ARCHDIA, '```', '', '```graph', GRAPH, '```'].join('\n');
    await writeFile(request, path, markdown);
    await page.setViewportSize({ width: 1080, height: 780 });
    await page.goto(path);

    for (const prefix of ['archdia', 'graph']) {
        const svg = page.locator(`svg.${prefix}-svg`);
        const shape = svg.locator(`[data-${prefix}-id="Example"]`);
        await expect(shape).toBeVisible();
        await shape.hover();
        const table = svg.getByRole('table');
        const handle = handleFor(table, 0);
        await handle.hover();
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const initial = await measure(table);
        await checkDrag(page, table, 0, -24);

        await shape.press('Enter');
        await expect(handle).toBeFocused();
        await handle.press('Enter');
        expect((await measure(table)).columns).toEqual(initial.columns);
    }
});

test('resizes a table in the integrated user manual', async ({ page }) => {
    await page.goto('works?manual=quick-guide/components-and-installation.md');
    const manual = page.getByRole('region', { name: 'User manual' });
    const table = manual.getByRole('table').first();
    await checkDrag(page, table, 1, 24);
});

test('keeps a long criteria × options matrix comment readable and its Markdown table resizable at the edge', async ({ page, request }) => {
    const path = 'smoke/comment-table-columns.cropt.json';
    const criteria = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, label: `Criterion ${i}` }));
    const options = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, label: `Option ${i}`, assessments: {} }));
    const comment = [TABLE, 'A long explanation. '.repeat(150), 'End of the comment.'].join('\n\n');
    await writeFile(request, path, JSON.stringify({
        criteria,
        options: [...options, { id: 'browser', label: 'Browser', assessments: { c19: { level: 'not-supported', comment } } }],
    }));
    await page.setViewportSize({ width: 850, height: 650 });
    await page.goto(path);
    const trigger = page.getByRole('button', { name: 'Not Supported for Criterion 19, Browser' });
    await trigger.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip.locator('strong').first()).toHaveText('Not Supported');
    await expect(tooltip).toContainText('End of the comment.');
    expect(await tooltip.evaluate(element => {
        const box = element.getBoundingClientRect();
        return !element.closest('.cropt-table-wrap') && box.left >= 0 && box.top >= 0
            && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
    })).toBe(true);
    const body = tooltip.locator('.cropt-comment-content');
    const table = body.getByRole('table');
    await handleFor(table, 0).hover();
    await expect(tooltip).toBeVisible();
    expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await trigger.press('Enter');
    await handleFor(table, 0).click({ trial: true });
    await checkDrag(page, table, 0, -24);
    await trigger.press('Escape');
    await expect(tooltip).toBeHidden();
});
