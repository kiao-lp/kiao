import { type Page, test, expect, workerApi, resetViewState, flushViewState } from '../harness';

test.beforeEach(async ({ request }) => {
    const response = await request.put(`${workerApi()}/config/dashboard-view-state.json`, {
        data: {
            version: 1, folders: {}, files: {},
            global: { toolBars: {
                off: ['left'], width: {}, secondCentralArea: false,
                placement: { 'hybridflow-ui-flow-node': 'right' },
                selected: { right: 'hybridflow-ui-flow-node' },
            } },
        },
    });
    expect(response.ok()).toBeTruthy();
});
test.afterEach(async ({ page }) => {
    await flushViewState(page);
    await resetViewState();
});

async function openValueBoard(page: Page, fields: {
    title: string; size: { w: number; h?: number }; valueType?: string; value: object;
}) {
    const stamp = { createdAt: '2026-10-25T08:00:00Z', updatedAt: '2026-10-25T08:00:00Z', revision: 1 };
    const value = {
        id: 'config', type: 'value', status: 'ready', spot: { x: 80, y: 80 }, ...fields, ...stamp,
    };
    const board = {
        board: { id: 'values', slug: 'values', name: 'Values', archived: false, ...stamp },
        flowNodes: [value], workflows: [], cursor: 0,
    };

    // Stub hybridflow-store at the HTTP boundary and apply writes to the fixture.
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        if (path === '/boards/values/flow-nodes/config' && route.request().method() === 'PATCH') {
            Object.assign(value, route.request().postDataJSON(), { revision: value.revision + 1 });
            await route.fulfill({ json: value });
        } else if (path === '/boards/values') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/changes') {
            await route.abort();
        } else {
            await route.fulfill({ json: { agents: [], runners: [] } });
        }
    });

    await page.goto('hybridflow/boards/values');
    const card = page.getByTestId('flow-node-value-card');
    await expect(card).toHaveText(fields.title);
    return { card, value };
}

test('shrinks a saved value card to one line and keeps its height after reload', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const title = "principes, glossaires, contraintes, structure, exigences, requêtes de changement d'architecture, changements de code";
    const { card, value } = await openValueBoard(page, {
        title, size: { w: 910, h: 56 }, valueType: 'json-schema', value: {},
    });
    await expect(card).toHaveCSS('height', '56px');
    await card.click();
    const edge = page.locator('[data-testid="card-resize-edge"][data-edge="bottom"]');
    await edge.hover();
    const box = (await edge.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 40, { steps: 4 });
    await page.mouse.up();
    await expect(card).toHaveCSS('height', '38px');
    await expect.poll(() => value.size).toEqual({ w: 910, h: 38 });
    await page.reload();
    await expect(card).toHaveCSS('height', '38px');
    await expect(card.getByText(title, { exact: true })).toHaveCSS('height', '24px');
});

test('shows value titles and edits shared JSON drafts in CodeMirror', async ({ page }) => {
    const title = 'Configuration for the weekly review and the next release';
    const { card, value } = await openValueBoard(page, { title, size: { w: 140 }, value: { endpoint: 'local' } });
    const kind = card.getByRole('img', { name: 'Value', exact: true });
    const icon = (await kind.boundingBox())!;
    const lines = await card.getByText(title, { exact: true }).evaluate(element => {
        const text = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())!;
        const range = document.createRange();
        range.selectNodeContents(text);
        return [...range.getClientRects()].map(({ left, top }) => ({ left, top }));
    });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0].top).toBeLessThan(icon.y + icon.height);
    expect(lines[0].left).toBeGreaterThan(icon.x + icon.width);
    for (const line of lines.slice(1)) {
        expect(line.left).toBeCloseTo(icon.x, 1);
    }
    await kind.focus();
    await expect(page.getByRole('tooltip')).toHaveText('Value');
    await expect(card.getByRole('button', { name: 'Copy JSON' })).toHaveCount(0);

    await card.click();
    const panel = page.getByTestId('flow-node-panel');
    const source = panel.getByRole('textbox', { name: 'Value JSON', exact: true });
    await expect(source).toContainText('"endpoint"');
    await expect(panel.locator('.cm-lineNumbers')).toBeVisible();
    const compact = '{"endpoint":"local","enabled":true}';
    await source.fill(compact);
    await expect.poll(() => value.value).toEqual(JSON.parse(compact));
    await expect(source).toHaveText(compact);

    await source.fill('{"endpoint":');
    await expect(panel.getByRole('alert')).toHaveText('Invalid JSON');
    await panel.getByRole('textbox', { name: 'Value title' }).fill('Settings');
    await expect.poll(() => value.title).toBe('Settings');
    expect(value.value).toEqual(JSON.parse(compact));
    await expect(source).toHaveText('{"endpoint":');

    const edited = '{"endpoint":"updated"}';
    await source.fill(edited);
    await expect.poll(() => value.value).toEqual(JSON.parse(edited));
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(card).toHaveText('Settings');
    const spareHeight = await card.getByText('Settings', { exact: true }).evaluate(title => {
        const card = title.parentElement!;
        const { paddingTop, paddingBottom } = getComputedStyle(card);
        return card.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom) - title.offsetHeight;
    });
    expect(Math.abs(spareHeight)).toBeLessThanOrEqual(1);

    await page.reload();
    await expect(card).toHaveText('Settings');
    await card.click();
    await expect(source).toContainText('"updated"');
});

test('types a value by a saved JSON Schema value', async ({ page }) => {
    const stamp = { createdAt: '2026-10-25T08:00:00Z', updatedAt: '2026-10-25T08:00:00Z', revision: 1 };
    const schemaId = '11111111-1111-1111-1111-111111111111';
    const schema = {
        id: schemaId, title: 'Person', type: 'value', status: 'ready',
        value: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        spot: { x: 80, y: 80 }, ...stamp,
    } as Record<string, unknown>;
    const typed = {
        id: '22222222-2222-2222-2222-222222222222', title: 'Ada', type: 'value', status: 'ready',
        value: { name: 'Ada' }, spot: { x: 80, y: 320 }, ...stamp,
    } as Record<string, unknown>;
    const nodes: Record<string, Record<string, unknown>> = { [schemaId]: schema, [String(typed.id)]: typed };
    const board = {
        board: { id: 'typed', slug: 'typed', name: 'Typed', archived: false, ...stamp },
        flowNodes: [schema, typed], workflows: [], cursor: 0,
    };
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        const patch = path.match(/^\/boards\/typed\/flow-nodes\/(.+)$/);
        if (patch && route.request().method() === 'PATCH') {
            const node = nodes[patch[1]];
            Object.assign(node, route.request().postDataJSON(), { revision: Number(node.revision) + 1 });
            await route.fulfill({ json: node });
        } else if (path === '/boards/typed') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/changes') {
            await route.abort();
        } else {
            await route.fulfill({ json: { agents: [], runners: [] } });
        }
    });

    await page.goto('hybridflow/boards/typed');
    const cards = page.getByTestId('flow-node-value-card');
    await cards.filter({ hasText: 'Person' }).click();
    const panel = page.getByTestId('flow-node-panel');
    const typeSelect = panel.getByTestId('flow-node-value-type');
    await expect(typeSelect).toContainText('No type');
    await typeSelect.click();
    await page.locator('.ant-select-item-option', { hasText: 'JSON Schema' }).click();
    await expect.poll(() => schema.valueType).toBe('json-schema');

    const source = panel.getByRole('textbox', { name: 'Value JSON', exact: true });
    await source.fill('{"type":"object","properties":{"name":{"type":"strng"}}}');
    await expect(panel.locator('.cm-lintRange-error').first()).toBeVisible();
    await source.fill('{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}');
    await expect(panel.locator('.cm-lintRange-error')).toHaveCount(0);
    await expect.poll(() => schema.value).toEqual(
        { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] });

    const presentation = { name: { 'ui:title': 'Display name', 'ui:widget': 'textarea' } };
    await panel.getByRole('tab', { name: 'UI Schema', exact: true }).click();
    const uiSource = panel.getByRole('textbox', { name: 'UI Schema JSON' });
    await uiSource.fill('[]');
    await expect(panel.getByRole('alert')).toContainText('must be a JSON object');
    expect(schema.uiSchema).toBeUndefined();
    await panel.getByRole('tab', { name: 'JSON Schema', exact: true }).click();
    await panel.getByRole('tab', { name: 'UI Schema', exact: true }).click();
    await expect(uiSource).toHaveText('[]');
    await uiSource.fill(JSON.stringify(presentation));
    await expect.poll(() => schema.uiSchema).toEqual(presentation);

    await cards.filter({ hasText: 'Ada' }).click();
    await expect(panel.getByRole('textbox', { name: 'Value title' })).toHaveValue('Ada');
    const typedSelect = panel.getByTestId('flow-node-value-type');
    await typedSelect.click();
    await page.locator('.ant-select-item-option', { hasText: 'Person' }).click();
    await expect.poll(() => typed.valueType).toBe(schemaId);

    await expect(panel.getByRole('button', { name: 'Form', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const personName = panel.getByRole('textbox', { name: /Display name/ });
    await expect(personName).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(personName).toHaveValue('Ada');
    await personName.fill('Jo');
    await expect.poll(() => typed.value).toEqual({ name: 'Jo' });
    await panel.getByRole('button', { name: 'JSON', exact: true }).click();
    await expect(source).toContainText('Jo');
    await source.fill('{"name":');
    await panel.getByRole('button', { name: 'Form', exact: true }).click();
    await expect(panel.getByText(/Your draft is kept there/)).toBeVisible();
    await panel.getByRole('button', { name: 'JSON', exact: true }).click();
    await expect(source).toHaveText('{"name":');
    await source.fill('{"name":42}');
    await expect(panel.locator('.cm-lintRange-error').first()).toBeVisible();
    await source.fill('{"name":"Ada"}');
    await expect(panel.locator('.cm-lintRange-error')).toHaveCount(0);

    await page.reload();
    await cards.filter({ hasText: 'Ada' }).click();
    await expect(panel.getByTestId('flow-node-value-type')).toContainText('Person');
    await expect(personName).toHaveValue('Ada');
    await cards.filter({ hasText: 'Person' }).click();
    await panel.getByRole('tab', { name: 'UI Schema', exact: true }).click();
    await uiSource.fill('');
    await expect.poll(() => schema.uiSchema).toBeNull();
    await cards.filter({ hasText: 'Ada' }).click();
    await expect(panel.getByRole('textbox', { name: /\bName$/ })).toHaveValue('Ada');
    expect(typed.valueType).toBe(schemaId);
});

test('selects an AI output schema from another board', async ({ page }) => {
    const stamp = { createdAt: '2026-10-26T08:00:00Z', updatedAt: '2026-10-26T08:00:00Z', revision: 1 };
    const schemaId = '11111111-1111-1111-1111-111111111111';
    const task: Record<string, unknown> = {
        id: 'writer', title: 'Write a greeting', type: 'ai', status: 'ready',
        body: 'Write a greeting.', spot: { x: 80, y: 80 }, ...stamp,
    };
    const board = {
        board: { id: 'tasks', slug: 'tasks', name: 'Tasks', archived: false, ...stamp },
        flowNodes: [task], workflows: [], cursor: 0,
    };
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        if (path === '/schema-values') {
            await route.fulfill({ json: { schemaValues: [{
                id: schemaId, title: 'Greeting', boardName: 'Shared schemas', boardSlug: 'shared-schemas',
                value: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
            }] } });
        } else if (path === '/boards/tasks/flow-nodes/writer' && route.request().method() === 'PATCH') {
            Object.assign(task, route.request().postDataJSON(), { revision: Number(task.revision) + 1 });
            await route.fulfill({ json: task });
        } else if (path === '/boards/tasks') {
            await route.fulfill({ json: board });
        } else if (path === '/boards') {
            await route.fulfill({ json: { boards: [board.board] } });
        } else if (path === '/changes') {
            await route.abort();
        } else {
            await route.fulfill({ json: { agents: [], runners: [] } });
        }
    });
    await page.goto('hybridflow/boards/tasks');
    await page.locator('[data-flow-node-id="writer"]').click();
    const panel = page.getByTestId('flow-node-panel');
    const select = panel.getByTestId('flow-node-output-type');
    await expect(select).toContainText('No output type');
    await select.click();
    await page.locator('.ant-select-item-option', { hasText: 'Shared schemas / Greeting' }).click();
    await expect.poll(() => task.outputType).toBe(schemaId);
    await page.reload();
    await page.locator('[data-flow-node-id="writer"]').click();
    await expect(select).toContainText('Greeting');
    await select.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Shared schemas / Greeting' })).toBeVisible();
    await select.click();
    await page.locator('.ant-select-item-option', { hasText: 'No output type' }).click();
    await expect.poll(() => task.outputType).toBe('');
    await expect(select).toContainText('No output type');
});
