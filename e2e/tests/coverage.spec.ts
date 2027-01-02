import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { closePage, expect, test } from './harness';

test('retains both editors across a document navigation', async ({ page }, info) => {
    await page.goto('smoke/narration.FR.ttst.md');
    await expect(page.locator('.ttst-container')).toBeVisible();
    await expect(page).toHaveTitle('narration.FR');
    await expect(page.getByRole('textbox', { name: 'Script' })).toHaveValue(/Bienvenue/);

    await page.goto('welcome.md');
    await expect(page.locator('.configured-markdown-container')).toBeVisible();

    const dir = process.env.E2E_COVERAGE_DIR;
    if (!dir) return;
    // Convert only this attempt. Another scenario or retry could hide a lost editor.
    await closePage(page);
    const path = join(dir, info.testId + '-' + info.retry + '.json.gz');
    const capture = JSON.parse(gunzipSync(readFileSync(path)).toString());
    expect(capture.problem).toBeUndefined();

    const { scriptProfiles } = require('../../bin/architecture/coverage/browser-profile.cjs');
    const shared = 'exchange/dashboard/src/index.tsx';
    const files = [
        shared,
        'exchange/dashboard/src/plugins/ttst-edit/TtstEditor.tsx',
        'exchange/dashboard/src/plugins/markdown-edit/MainView.tsx',
    ];
    const scope = files.map(file => ({ file, language: 'script' }));
    const entries = capture.entries.filter(({ file }: { file: string }) => files.includes(file));
    const suite = { captures: {}, gaps: [] };
    const profiles = await scriptProfiles(resolve(__dirname, '../..'), dir, scope, suite, [{ entries, attempt: info.title }]);
    expect(suite.gaps).toEqual([]);
    for (const file of files)
        expect(profiles.get(file)?.statements, file).toContainEqual(expect.objectContaining({ hit: true }));

    // Both documents execute the entry point. Each statement must appear once.
    expect(entries.filter(({ file }: { file: string }) => file === shared)).toHaveLength(2);
    const statements = profiles.get(shared).statements;
    const locations = new Set<string>();
    for (const { line, column, end, endColumn } of statements) locations.add(`${line}:${column}-${end}:${endColumn}`);
    expect(locations.size).toBe(statements.length);
});
