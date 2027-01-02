import { test, expect, workerApi, type APIRequestContext } from '../harness';

const FILE = 'smoke/markdown-rendering.md';
const MARKDOWN = [
    '# Markdown rendering',
    '',
    'Inline formula $\\mathrm{A} + x^2$.',
    '',
    '$$',
    '\\frac{1}{2}',
    '$$',
    '',
    '```mermaid',
    'flowchart LR',
    '    A["$$x^2$$"] --> B[Result]',
    '```',
    '',
    '```mermaid',
    'sequenceDiagram',
    '    Alice->>Bob: Hello',
    '```',
].join('\n');

test.use({
    serviceWorkers: 'block',
    // At this scale Chromium reports a 120px label as 120.000015px during layout.
    launchOptions: { args: ['--force-device-scale-factor=1.75'] },
});

async function writeMarkdown(request: APIRequestContext, markdown: string) {
    const updated = await request.put(`${workerApi()}/update?path=${encodeURIComponent(FILE)}`, {
        multipart: { file: { name: 'markdown-rendering.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown) } },
    });
    expect(updated.ok()).toBeTruthy();
}

test('Mermaid labels fit at fractional display scales in dev and built previews', async ({ page, request }) => {
    const labels = ['Verify published KIAO', 'Verify KIAO image'];
    await writeMarkdown(request, [
        '```mermaid',
        'flowchart TD',
        `    A["${labels[0]}"] --> B["${labels[1]}"]`,
        '```',
    ].join('\n'));
    await page.goto(FILE);

    for (const text of labels) {
        const label = page.locator('.mermaid .node foreignObject').filter({ hasText: text });
        await expect(label).toBeVisible();
        // The full text stays in the DOM even when the SVG clips the end of a line.
        const overflow = await label.evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element.querySelector('.nodeLabel')!);
            const content = range.getBoundingClientRect();
            const box = element.getBoundingClientRect();
            return Math.max(box.left - content.left, content.right - box.right,
                box.top - content.top, content.bottom - box.bottom);
        });
        expect(overflow, text).toBeLessThan(1);
    }
});

test('the built preview loads Mermaid on demand and renders math with local fonts across themes', async ({ page, request }) => {
    test.skip(process.env.E2E_BUILT !== '1', 'Exercises the production import map and font assets');
    await writeMarkdown(request, MARKDOWN);

    let releaseMermaid!: () => void;
    const pendingMermaid = new Promise<void>(resolve => { releaseMermaid = resolve; });
    let mermaidRequested = false;
    await page.route(/\/(?:runtime\/mermaid\.js|assets\/mermaid\.core-[^/]+\.js)$/, async route => {
        mermaidRequested = true;
        await pendingMermaid;
        await route.continue();
    });

    const preview = page.locator('[data-split-part="preview"] .configured-markdown-container');
    const inlineMath = preview.locator('p', { hasText: 'Inline formula' }).locator('.katex');
    const blockMath = preview.locator('.katex-display .katex');
    try {
        await page.goto('folder-a/note.md', { waitUntil: 'commit' });
        await expect(preview).toBeVisible();
        expect(mermaidRequested).toBe(false);

        await page.goto(FILE, { waitUntil: 'commit' });
        await expect.poll(() => mermaidRequested).toBe(true);
        await expect(inlineMath.locator('.katex-html')).toBeVisible();
        await expect(inlineMath.locator('annotation')).toHaveText('\\mathrm{A} + x^2');
        await expect(blockMath.locator('.katex-html')).toBeVisible();
        await expect(blockMath.locator('annotation')).toHaveText('\\frac{1}{2}');
        await expect(inlineMath).toHaveCSS('font-family', /^KaTeX_Main,/);
        const fonts = await page.evaluate(async () => (
            await document.fonts.load('16px KaTeX_Main', 'A')
        ).map(font => font.status));
        expect(fonts).toContain('loaded');
        const localFont = await page.evaluate(() => performance.getEntriesByType('resource').some(({ name }) => {
            const url = new URL(name);
            return url.origin === location.origin && url.pathname.startsWith('/dashboard/assets/KaTeX_Main-');
        }));
        expect(localFont).toBe(true);
        await expect(preview.locator('.mermaid svg')).toHaveCount(0);
    } finally {
        releaseMermaid();
    }

    const diagrams = preview.locator('.mermaid');
    const flowchart = diagrams.nth(0).locator('svg');
    const sequence = diagrams.nth(1).locator('svg');
    await expect(flowchart.locator('math msup')).toBeVisible();
    await expect(flowchart).toContainText('Result');
    await expect(sequence).toBeVisible();
    await expect(sequence).toContainText('Hello');

    const node = flowchart.locator('.node rect').first();
    const fill = () => node.evaluate(element => getComputedStyle(element).fill);
    let previousFill = await fill();
    for (const [label, theme] of [['Dark', 'dark'], ['Pro light', 'pro-light']]) {
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Theme/ }).hover();
        await page.getByRole('menuitemradio', { name: label, exact: true }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect.poll(fill).not.toBe(previousFill);
        previousFill = await fill();
        await expect(sequence).toBeVisible();
        await expect(inlineMath.locator('.katex-html')).toBeVisible();
        await expect(blockMath.locator('.katex-html')).toBeVisible();
    }
});
