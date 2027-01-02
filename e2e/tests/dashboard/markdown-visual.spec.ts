import { test, expect, fileUrl, flushViewState, modifiedAt, resetViewState, showMarkdownEditor, workerApi, type APIRequestContext } from '../harness';
import { contrast } from '../contrast';

const path = 'smoke/visual.md';
const header = '---\n# Keep this comment\ndocument:\n  status: DRAFT\ncustom: "unchanged"\n---\n';
const blocks = '# Agenda\n\n- [x] Ready\n- [ ] Later\n\n![Figure](drawing.svg)\n\n```mermaid\ngraph TD\nA-->B\n```';
const source = header + '\n' + blocks + '\n\nClosing words.\n';
const saved = () => fetch(fileUrl(path)).then(response => response.text());

async function write(request: APIRequestContext, markdown: string, destination = path) {
    const response = await request.put(`${workerApi()}/update?path=${destination}`, {
        multipart: { file: { name: destination.split('/').pop()!, mimeType: 'text/markdown', buffer: Buffer.from(markdown) } },
    });
    expect(response.ok()).toBeTruthy();
}

test.beforeEach(resetViewState);
test.afterEach(async ({ page, request }) => {
    await flushViewState(page);
    await resetViewState();
    await request.delete(`${workerApi()}/delete?path=${path}`);
});

test('switches without writing, then formats the draft and restores both panes immediately', async ({ page, request }) => {
    await write(request, source);
    const initial = await modifiedAt(request, path);
    await page.goto(path);
    const toggle = page.getByRole('button', { name: 'Visual editor', exact: true });
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    await toggle.click();
    await expect(visual.getByRole('heading', { name: 'Agenda' })).toBeVisible();
    await expect(visual).not.toContainText('DRAFT');
    await expect(visual.getByRole('img', { name: 'Figure' })).toHaveAttribute('src', /getFile.*drawing.svg/);
    await expect(page.locator('[data-split-part="preview"]')).toHaveCount(0);
    await toggle.click();
    await expect(page.locator('[data-split-part="preview"]')).toBeVisible();
    await expect(page.locator('.cm-content')).toHaveCount(0);
    await showMarkdownEditor(page);
    expect(await modifiedAt(request, path)).toBe(initial);
    const code = page.locator('.cm-content').first();
    await code.press('ControlOrMeta+End');
    expect(await saved()).toBe(source);
    await page.keyboard.type('\nFinal note');
    await toggle.click();
    await expect(visual).toContainText('Final note');
    await visual.press('ControlOrMeta+End');
    await page.keyboard.press('Shift+Home');
    await page.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(visual.locator('strong')).toHaveText('Final note');
    await toggle.click();
    await expect(code).toContainText('**Final note**');
    await expect(page.locator('[data-split-part="preview"] strong')).toHaveText('Final note');
    await expect.poll(saved).toContain('**Final note**');
    expect(await saved()).toContain(header + '\n' + blocks);
});

test('edits an empty file on a narrow screen, saves and reopens the visual mode', async ({ page, request }) => {
    await write(request, '');
    await page.setViewportSize({ width: 560, height: 780 });
    await page.goto(path);
    const toggle = page.getByRole('button', { name: 'Visual editor', exact: true });
    await toggle.click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    await visual.click();
    await page.keyboard.type('My plan');
    await page.getByRole('button', { name: 'Link', exact: true }).click({ trial: true });
    await page.getByRole('button', { name: 'Paragraph style' }).click();
    await page.getByRole('menuitem', { name: 'Heading 2' }).click();
    await expect(visual.locator('h2')).toHaveText('My plan');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(visual.locator('p')).toHaveText('My plan');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await visual.press('ControlOrMeta+s');
    await expect.poll(saved).toContain('## My plan');
    await flushViewState(page);
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(visual.locator('h2')).toHaveText('My plan');
    await toggle.click();
    await expect(page.locator('[data-split-part="preview"] h2')).toHaveText('My plan');
});

test('follows external changes, edits a link and keeps the latest metadata', async ({ page, request }) => {
    await write(request, source);
    await page.goto(path);
    await page.getByRole('button', { name: 'Visual editor', exact: true }).click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    await expect(visual).toContainText('Closing words.');
    const second = Math.floor(Date.now() / 1000);
    await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(second);
    await write(request, header + '\n# New version\n\nDetails\n');
    await expect(visual).toContainText('New version');
    await page.getByRole('combobox', { name: 'Document status' }).click();
    await page.getByText('Approved — validated and published', { exact: true }).click();
    await visual.press('ControlOrMeta+End');
    await page.keyboard.press('Shift+Home');
    const link = page.getByRole('button', { name: 'Link', exact: true });
    await link.click();
    const address = page.getByRole('textbox', { name: 'Link address' });
    await address.fill('/notes/meeting.md');
    await address.press('Enter');
    await expect(visual.getByRole('link', { name: 'Details' })).toHaveAttribute('href', '/notes/meeting.md');
    await expect.poll(saved).toContain('[Details](/notes/meeting.md)');
    expect(await saved()).toContain('status: APPROVED');
    expect(await saved()).toContain('# Keep this comment');
    expect(await saved()).not.toContain('Closing words.');
});

test('moves the caret to the section chosen from the table of contents', async ({ page, request }) => {
    await write(request, source + '\nLong text.\n\n'.repeat(60) + '## Budget\n');
    await page.goto(path);
    await page.getByRole('button', { name: 'Visual editor', exact: true }).click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    const heading = visual.getByRole('heading', { name: 'Budget' });
    await expect(heading).toBeVisible();
    await expect(heading).not.toBeInViewport();
    await page.getByRole('button', { name: 'Table of Contents' }).click();
    await page.getByRole('menuitem', { name: 'Budget' }).click();
    await expect(heading).toBeInViewport();
    await page.keyboard.type('Annual ');
    await expect(heading).toHaveText('Annual Budget');
});

test('clears a document without leaving formatting placeholders', async ({ page, request }) => {
    await write(request, '# Remove this\n');
    await page.goto(path);
    await page.getByRole('button', { name: 'Visual editor', exact: true }).click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    await visual.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect.poll(saved).toBe('');
});

test('switches a skill between local Markdown views without exposing its YAML as prose', async ({ page }) => {
    await page.goto('works');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
    const catalogue = page.getByTestId('agentic-resources-panel');
    await catalogue.getByRole('tab', { name: 'Skills', exact: true }).click();
    await catalogue.getByRole('button', { name: 'Edit review-checklist', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit review-checklist' });
    const toggle = editor.getByRole('button', { name: 'Visual editor', exact: true });
    await toggle.click();
    const visual = editor.getByRole('textbox', { name: 'Visual Markdown editor' });
    await expect(visual).toContainText('Check that the delivered change meets each requirement.');
    await expect(visual).not.toContainText('description:');
    await toggle.click();
    await editor.getByRole('button', { name: 'Show Editor', exact: true }).click();
    await expect(editor.locator('.cm-content')).toContainText('name: review-checklist');
});

test('keeps editing and formatting legible in the dark theme for .markdown files', async ({ page, request }) => {
    const destination = 'smoke/Agenda.MARKDOWN';
    await write(request, source, destination);
    try {
        await request.put(`${workerApi()}/config/dashboard-view-state.json`, {
            data: { version: 1, global: { theme: 'dark' }, folders: {}, files: {} },
        });
        await page.goto(destination);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        const toggle = page.getByRole('button', { name: 'Visual editor', exact: true });
        await toggle.hover();
        await expect(page.getByRole('tooltip').locator('strong')).toHaveText('Visual editor');
        await expect(toggle).not.toHaveAttribute('title');
        await toggle.click();
        const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
        await visual.press('ControlOrMeta+End');
        const style = page.getByRole('button', { name: 'Paragraph style' });
        const size = await style.evaluate(button => parseFloat(getComputedStyle(button).fontSize));
        expect(size).toBeGreaterThanOrEqual(14);
        const colors = await visual.evaluate(box => ({
            text: getComputedStyle(box).color,
            background: getComputedStyle(box.closest('.markdown-visual')!).backgroundColor,
            size: parseFloat(getComputedStyle(box).fontSize),
        }));
        expect(colors.size).toBeGreaterThan(size);
        expect(contrast(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
        await page.getByRole('button', { name: 'Bulleted list' }).click();
        await expect(visual.locator('li').last()).toHaveText('Closing words.');
        await expect.poll(() => fetch(fileUrl(destination)).then(response => response.text())).toMatch(/[-*] Closing words\./);
    } finally {
        await request.delete(`${workerApi()}/delete?path=${destination}`);
    }
});
