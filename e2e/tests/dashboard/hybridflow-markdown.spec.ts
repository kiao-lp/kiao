import { test, expect, fileUrl, resetViewState, showMarkdownEditor, workerApi, type Locator } from '../harness';

const file = 'smoke/decisions.md';
const image = 'smoke/decisions.assets/01-hybridflow.svg';

async function connections(root: Locator) {
    return root.evaluate(el => ({
        paths: Array.from(el.querySelectorAll('[data-testid="content-link"]'), path => ({
            to: path.getAttribute('data-to'), d: path.getAttribute('d'),
            arrowhead: !!path.getAttribute('marker-end'), dash: path.getAttribute('stroke-dasharray'),
        })),
        labels: Array.from(el.querySelectorAll('[data-testid="branch-label"]'), label => ({
            to: label.getAttribute('data-to'), text: label.textContent, transform: label.getAttribute('transform'),
        })),
    }));
}

async function illustration(root: Locator) {
    return root.evaluate(el => {
        const rect = (r: Element) => ['x', 'y', 'width', 'height'].map(attr => Number(r.getAttribute(attr)));
        return {
            groups: Array.from(el.querySelectorAll('[data-workflow] rect'), rect),
            cards: Array.from(el.querySelectorAll('[data-card]'), card => {
                const rectEl = card.querySelector(':scope > rect');
                return [
                    card.getAttribute('data-card'), card.getAttribute('transform'),
                    ...(rectEl ? rect(rectEl).slice(2) : [card.querySelector('rect')?.getAttribute('transform')]),
                ];
            }),
            mark: el.querySelector('[data-type="exclusive-gateway"] svg path')?.getAttribute('d'),
        };
    });
}

test('publishes a local illustration of a board with two named branches and reopens it without the board', async ({ page, request, context }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await resetViewState();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 1800, height: 960 });
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: 'Illustration ' + crypto.randomUUID() } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = api + '/' + board.slug;
    const [review, decision, publish, revise] = Array.from({ length: 4 }, () => crypto.randomUUID());
    try {
        const group = await request.post(path + '/workflows', { data: { name: 'Editorial review', values: { secret: 'internal' } } });
        expect(group.ok(), await group.text()).toBe(true);
        const workflow = (await group.json()).id;
        const added = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: review, type: 'human', title: 'Review', body: 'Internal instructions', workflow,
                spot: { x: 42, y: 155 }, size: { w: 172 }, onSuccess: { flowNode: decision } },
            { id: decision, type: 'exclusive-gateway', title: 'Accepted?', workflow,
                spot: { x: 305, y: 145 }, size: { w: 154, h: 130 },
                onSuccess: { flowNodes: [publish, revise] }, branchLabels: { [publish]: 'Publish', [revise]: 'Correct' },
                routes: [{ condition: 'input.ok', flowNode: publish }, { condition: 'true', flowNode: revise }] },
            { id: publish, type: 'hybrid', title: 'Send', spot: { x: 601, y: 66 }, size: { w: 175, h: 88 } },
            { id: revise, type: 'ai', title: 'Revise', spot: { x: 601, y: 279 }, size: { w: 188, h: 92 } },
        ] } });
        expect(added.ok(), await added.text()).toBe(true);
        await page.goto('hybridflow/boards/' + board.slug);
        const canvas = page.getByTestId('content-canvas');
        await expect(canvas.getByTestId('branch-label')).toHaveCount(2);
        await page.evaluate(() => document.fonts.ready);
        const groups = await canvas.getByTestId('content-workflow').evaluateAll(items =>
            items.map(element => {
                const el = element as HTMLElement;
                return [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight];
            }));
        const cards = await canvas.getByTestId('content-card').evaluateAll(items => items.map(element => {
            const el = element as HTMLElement;
            return [el.dataset.flowNode, `translate(${el.offsetLeft} ${el.offsetTop})`,
                ...(el.querySelector('[data-shape="diamond"]') ? ['rotate(45)'] : [el.offsetWidth, el.offsetHeight])];
        }));
        const mark = await canvas.locator('[data-link-glyph] svg path').first().getAttribute('d');
        const original = await connections(canvas);
        await canvas.screenshot({ path: test.info().outputPath('board.png') });
        await canvas.click({ button: 'right', position: { x: 9, y: 9 } });
        await page.getByRole('menuitem', { name: 'Copy visible board as Markdown' }).click();
        await expect(page.getByText(/Board copied as Markdown/)).toBeVisible();
        const source = await page.evaluate(() => navigator.clipboard.readText());
        expect(source).toMatch(/^```hybridflow/);
        expect(source).not.toMatch(/input\.ok|internal|settings|routes|chat|values|revision/i);
        const updated = await request.put(workerApi() + '/update?path=' + encodeURIComponent(file), {
            multipart: { file: { name: 'decisions.md', mimeType: 'text/markdown', buffer: Buffer.from(source) } },
        });
        expect(updated.ok(), await updated.text()).toBe(true);
        await page.goto('about:blank');
        await resetViewState();
        const calls: string[] = [];
        await page.route('**/api/{hybridflow,hybridflow-runner}/**', async route => {
            const url = new URL(route.request().url());
            if (url.pathname.includes('/boards/') || url.pathname.includes('chain-runs') || route.request().method() !== 'GET') {
                calls.push(url.pathname);
            }
            await route.abort();
        });
        await page.goto(file);
        const svg = page.locator('svg[data-hybridflow]');
        await expect(svg).toBeVisible();
        await expect(svg.locator('text').filter({ hasText: 'Editorial review' })).toBeVisible();
        await expect(svg.locator('button, foreignObject, script, image, a')).toHaveCount(0);
        await svg.screenshot({ path: test.info().outputPath('preview.png') });
        expect(await illustration(svg)).toEqual({ groups, cards, mark });
        expect(await connections(svg)).toEqual(original);
        const widths = (root: Locator) => root.getByTestId('branch-label').evaluateAll(labels =>
            labels.map(label => (label as SVGTextElement).getBBox().width));
        const previewWidths = await widths(svg);
        expect(previewWidths.every(w => w > 0)).toBe(true);

        const publishDocument = async () => {
            await page.goto('smoke');
            await page.getByTestId('browser-item-' + file).click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Render diagrams' }).click();
            await expect(page.locator('.ant-message-success')).toContainText('1 diagram rendered');
            const markdown = await (await request.get(fileUrl(file))).text();
            expect(markdown).toContain('<!-- kiao:diagram');
            expect(markdown).toContain('![Hybridflow board 1](decisions.assets/01-hybridflow.svg)');
            return (await request.get(fileUrl(image))).text();
        };
        const drawing = await publishDocument();
        expect(drawing).not.toMatch(/foreignObject|<script|<image|\bhref=|var\(|url\((?!#)/);
        const outside = await context.newPage();
        await outside.goto('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(drawing));
        const isolated = outside.locator('svg[data-hybridflow]');
        await expect(isolated).toBeVisible();
        expect(await illustration(isolated)).toEqual({ groups, cards, mark });
        expect(await connections(isolated)).toEqual(original);
        (await widths(isolated)).forEach((w, i) => expect(Math.abs(w - previewWidths[i])).toBeLessThan(1));
        await isolated.screenshot({ path: test.info().outputPath('outside.png') });
        await outside.close();

        await page.goto(file);
        await showMarkdownEditor(page);
        const editor = page.locator('[data-split-part="source"] .cm-content');
        const originalMarkdown = await (await request.get(fileUrl(file))).text();
        await editor.press('ControlOrMeta+a');
        await page.keyboard.insertText(originalMarkdown.replace('Correct', 'Rework'));
        await expect(svg.getByTestId('branch-label').filter({ hasText: 'Rework' })).toBeVisible();
        await expect.poll(async () => (await request.get(fileUrl(file))).text()).toContain('Rework');
        const saved = await (await request.get(path)).json();
        expect(saved.flowNodes.find((node: { id: string }) => node.id === decision).branchLabels[revise]).toBe('Correct');
        expect((await request.delete(path)).ok()).toBe(true);
        await page.reload();
        await expect(svg.getByTestId('branch-label').filter({ hasText: 'Rework' })).toBeVisible();
        await expect(page.locator('.configured-markdown-container img')).toHaveCount(0);
        expect(await publishDocument()).toContain('Rework');
        expect(calls).toEqual([]);
    } finally {
        await request.delete(path);
        await resetViewState();
    }
});
