import { test, expect, fileUrl, restoreFixture, showMarkdownEditor, type Locator } from '../harness';

/**
 * E2E: markdown edit → autosave → reload → persistence.
 *
 * The single most load-bearing user flow in the tool: type into a file and have
 * it survive a reload. The markdown editor autosaves on a 1s debounce (no explicit
 * save button), so we type, wait past the debounce, reload from scratch, and assert
 * the new text is still there.
 */

const TIMEOUT = 15000;

async function expectSaveShortcut(editor: Locator) {
    const prevented = await editor.evaluate(element => !element.dispatchEvent(new KeyboardEvent('keydown', {
        key: 's', ctrlKey: true, bubbles: true, cancelable: true,
    })));
    expect(prevented).toBe(true);
}

test('markdown edits autosave and survive a reload', async ({ page }) => {
    const marker = `roundtrip-${Date.now()}`;

    await page.goto('smoke/roundtrip.md');
    await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
    await showMarkdownEditor(page);

    // The CodeMirror source pane holds the editable markdown.
    const editor = page.locator('.cm-content').first();
    await expect(editor).toBeVisible({ timeout: TIMEOUT });
    await expect(editor).toContainText('Initial content line.');

    // Append a unique marker at the end of the document.
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(`\n${marker}`);

    // Autosave is debounced at 1s, and the file is where it lands: waiting for the marker to be
    // in it is both shorter than outlasting the debounce and a stronger thing to know.
    await expect.poll(() => fetch(fileUrl('smoke/roundtrip.md')).then(r => r.text()), { timeout: TIMEOUT })
        .toContain(marker);

    // Reload from scratch: a fresh document load must reflect the saved marker.
    await page.reload();
    await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
    const reloaded = page.locator('.cm-content').first();
    await expect(reloaded).toBeVisible({ timeout: TIMEOUT });
    await expect(reloaded).toContainText(marker, { timeout: TIMEOUT });
    // The original content is still present too — we appended, not replaced.
    await expect(reloaded).toContainText('Initial content line.');
    await expectSaveShortcut(reloaded);
});

test('Demo scripts save as text and reopen with playback controls', async ({ page, request }) => {
    const path = 'smoke/tour.demo.srt';
    const source = '00:00:00,000 --> 00:00:30,000 top\nNew introduction';
    await restoreFixture(request, path);
    try {
        await page.goto(path);
        const document = page.getByTestId('tool-bar-center');
        const editor = document.getByRole('textbox', { name: 'Demo script' });
        await expect(editor).toContainText('Welcome to the tour.');
        await editor.fill(source);
        await expectSaveShortcut(editor);
        await expect.poll(async () => (await request.get(fileUrl(path))).text()).toBe(source);
        await page.reload();
        await expect(editor).toContainText('New introduction');
        await document.getByRole('button', { name: 'Start demo' }).click();
        await expect(page.locator('[data-area="global"][data-position="top"]')).toHaveText('New introduction');
        await document.getByRole('button', { name: 'Stop demo' }).click();
        await expect(page.locator('[data-area="global"][data-position="top"]')).toHaveCount(0);
    } finally {
        await restoreFixture(request, path);
    }
});

test('JSON Schema edits autosave and survive a reload', async ({ page }) => {
    const marker = `schema-roundtrip-${Date.now()}`;
    await page.goto('smoke/person.schema.json');
    const editor = page.locator('.json-schema-editor .cm-content');
    await expect(editor).toBeVisible({ timeout: TIMEOUT });
    await editor.fill(JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: marker,
        type: 'string',
    }, null, 2));
    await expect.poll(() => fetch(fileUrl('smoke/person.schema.json')).then(r => r.text()), { timeout: TIMEOUT })
        .toContain(marker);
    await page.reload();
    await expect(page.locator('.json-schema-editor .cm-content')).toContainText(marker, { timeout: TIMEOUT });
    await expectSaveShortcut(editor);
});

for (const script of [
    { path: 'smoke/hello.ps1', selector: '.code-codemirror-editor .cm-content', command: 'Write-Output' },
    { path: 'smoke/hello.cmd', selector: '.text-codemirror-editor .cm-content', command: 'echo' },
]) {
    test(`${script.path} edits autosave and survive a reload`, async ({ page }) => {
        const marker = `script-roundtrip-${Date.now()}`;
        await page.goto(script.path);
        const editor = page.locator(script.selector);
        await expect(editor).toContainText('Hello', { timeout: TIMEOUT });
        await editor.fill(`${script.command} "Hello ${marker}"`);
        await expect.poll(() => fetch(fileUrl(script.path)).then(r => r.text()), { timeout: TIMEOUT })
            .toContain(marker);
        await page.reload();
        await expect(editor).toContainText(marker, { timeout: TIMEOUT });
        if (script.path.endsWith('.ps1')) await expectSaveShortcut(editor);
    });
}

test('the activity log opens an empty document in the shared text editor and saves it', async ({ page }) => {
    const path = 'smoke/2026-08-04.actlog.jsonl';
    await page.setViewportSize({ width: 620, height: 720 });
    await page.goto(path);
    await expect(page).toHaveTitle('2026-08-04.actlog.jsonl', { timeout: TIMEOUT });
    const editor = page.locator('.text-codemirror-editor .cm-content');
    await expect(editor).toBeVisible({ timeout: TIMEOUT });
    const entry = JSON.stringify({ date: '2026-08-04', project: 'Docs', durationMinutes: 35 });
    await editor.fill(entry);
    await expect.poll(() => fetch(fileUrl(path)).then(r => r.text()), { timeout: TIMEOUT }).toContain(entry);
    await page.reload();
    await expect(editor).toContainText(entry, { timeout: TIMEOUT });
});
