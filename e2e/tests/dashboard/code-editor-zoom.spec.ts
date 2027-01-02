import { test, expect, flushViewState, showMarkdownEditor, workerApi, type APIRequestContext, type Locator, type Page } from '../harness';

const codeZoom = (page: Page) => page.getByRole('button', { name: 'Code zoom', exact: true });
const fontSizeOf = (code: Locator) => code.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize));

const chooseSize = async (page: Page, percentage: string) => {
    await codeZoom(page).click();
    await page.getByRole('menuitem', { name: percentage, exact: true }).click();
    await expect(codeZoom(page)).toHaveAttribute('aria-description', percentage);
};

const writeSources = async (request: APIRequestContext, files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
        const response = await request.put(`${workerApi()}/update?path=smoke/${name}`, {
            multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(content) } },
        });
        expect(response.ok(), `creating ${name}`).toBeTruthy();
    }
};

test('zooms source code in the document tab and remembers the size per file', async ({ page, request }) => {
    const python = Array.from({ length: 240 }, (_, index) => `# Line ${index + 1}`).join('\n');
    await writeSources(request, {
        'zoom.py': python,
        'zoom.yml': 'enabled: true\n',
        'zoom.go': 'package main\n',
        'zoom.cmd': 'echo Hello\n',
    });

    const zoom = page.getByTestId('tool-bar-center').getByRole('button', { name: 'Code zoom' });
    const editor = page.locator('.code-codemirror-editor');
    const scroller = editor.locator('.cm-scroller');
    const code = editor.locator('.cm-content');
    const fontSize = () => fontSizeOf(code);

    await page.goto('smoke/zoom.py');
    await expect(code).toContainText('# Line 1');
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    const defaultSize = await fontSize();
    const editorWidth = (await editor.boundingBox())!.width;

    const firstVisibleLine = () => scroller.evaluate(element => {
        const top = element.getBoundingClientRect().top;
        return [...element.querySelectorAll('.cm-line')]
            .find(line => line.getBoundingClientRect().top >= top)?.textContent;
    });
    await scroller.evaluate(element => { element.scrollTop = 2000; });
    await expect.poll(firstVisibleLine).toMatch(/^# Line \d{2,3}$/);
    const line = (await firstVisibleLine())!;
    const reading = code.getByText(line, { exact: true });

    await chooseSize(page, '150%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize * 1.5);
    await expect(reading, `keep ${line} in view`).toBeInViewport({ ratio: 0.5 });
    expect((await editor.boundingBox())!.width).toBe(editorWidth);

    await chooseSize(page, '75%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize * 0.75);
    await expect(reading, `keep ${line} in view`).toBeInViewport({ ratio: 0.5 });
    await flushViewState(page);

    await page.goto('smoke/zoom.yml');
    await expect(code).toContainText('enabled: true');
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    await chooseSize(page, '125%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize * 1.25);
    await flushViewState(page);

    await page.goto('smoke/zoom.go');
    await expect(code).toContainText('package main');
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    await chooseSize(page, '150%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize * 1.5);
    await zoom.dblclick();
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize);

    await page.goto('smoke/zoom.py');
    await expect(zoom).toHaveAttribute('aria-description', '75%');
    await expect.poll(fontSize).toBeCloseTo(defaultSize * 0.75);

    await page.setViewportSize({ width: 900, height: 720 });
    await page.goto('smoke/zoom.cmd');
    const script = page.locator('.text-codemirror-editor .cm-content');
    await expect(script).toContainText('echo Hello');
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    await chooseSize(page, '125%');
    await expect(script).toHaveCSS('font-size', `${defaultSize * 1.25}px`);
});

test('opens readable source formats in the code editor even without a custom icon', async ({ page, request }) => {
    const files = {
        'source-style.css': 'main { color: navy; }',
        'source-example.cpp': 'int main() { return 0; }',
        'Dockerfile': 'FROM scratch',
    };
    await writeSources(request, files);

    for (const [name, content] of Object.entries(files)) {
        await test.step(name, async () => {
            await page.goto(`smoke/${name}`);
            const code = page.locator('.code-codemirror-editor .cm-content');
            await expect(code).toHaveText(content);
            if (name === 'Dockerfile') await expect(code.locator('span', { hasText: 'FROM' })).toBeVisible();
            const initialSize = await fontSizeOf(code);
            await chooseSize(page, '125%');
            await expect.poll(() => fontSizeOf(code)).toBeCloseTo(initialSize * 1.25);
        });
    }
});

test('zooms the source views supplied by file plugins', async ({ page, request }) => {
    test.slow();
    await writeSources(request, { 'source-invalid.svg': '<svg', 'source-preview.md': '# Source and preview\n' });

    const files = [
        { name: 'person.schema.json', editor: '.json-schema-editor .cm-content' },
        {
            name: 'drawing.svg', editor: '.code-codemirror-editor .cm-content',
            openSource: () => page.locator('.svg-view-control').getByText('Source', { exact: true }).click(),
        },
        { name: 'source-invalid.svg', editor: '.svg-invalid-source .cm-content' },
        {
            name: 'comparison.cropt.json', editor: '.code-codemirror-editor .cm-content',
            openSource: () => page.getByRole('radio', { name: 'JSON source' }).press('Space'),
        },
        {
            name: 'example.graph.json', editor: '.graph-code-editor .cm-content',
            openSource: () => page.getByRole('button', { name: 'Edit File (JSON)' }).click(),
        },
        {
            name: 'diagram.arch.md', editor: '.archdia-code-editor .cm-content',
            openSource: () => page.getByRole('button', { name: 'Edit File (Raw)' }).click(),
        },
        { name: 'sample.txt', editor: '.text-codemirror-editor .cm-content' },
        { name: '2026-08-04.actlog.jsonl', editor: '.text-codemirror-editor .cm-content' },
    ];

    for (const { name, editor, openSource } of files) {
        await test.step(name, async () => {
            await page.goto(`smoke/${name}`);
            if (openSource) await openSource();
            const code = page.locator(editor);
            await expect(code).toBeVisible();
            const initialSize = await fontSizeOf(code);
            await chooseSize(page, '150%');
            await expect.poll(() => fontSizeOf(code)).toBeCloseTo(initialSize * 1.5);
            if (name === 'drawing.svg') {
                const view = page.locator('.svg-view-control');
                await view.getByText('Canvas', { exact: true }).click();
                await expect(page.getByRole('button', { name: 'Zoom', exact: true })).toHaveAttribute('aria-description', '100%');
                await expect(codeZoom(page)).toHaveCount(0);
                await view.getByText('Source', { exact: true }).click();
                await expect(codeZoom(page)).toHaveAttribute('aria-description', '150%');
            }
        });
    }

    await page.goto('smoke/source-preview.md');
    await showMarkdownEditor(page);
    const code = page.locator('.markdown-codemirror-editor .cm-content');
    const initialSize = await fontSizeOf(code);
    await chooseSize(page, '150%');
    await expect.poll(() => fontSizeOf(code)).toBeCloseTo(initialSize * 1.5);
    await expect(page.getByRole('button', { name: 'Preview zoom' })).toHaveAttribute('aria-description', '100%');
    await page.getByRole('button', { name: 'Switch to Voice Editor' }).click();
    await expect(page.locator('[data-split-part="source"] textarea')).toHaveCSS('font-size', `${initialSize * 1.5}px`);
});
