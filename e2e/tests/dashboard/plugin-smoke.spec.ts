import { readFile } from 'node:fs/promises';
import { test, expect, fileUrl, resetViewState, restoreFixture, workerApi } from '../harness';

/**
 * E2E smoke: every core plugin can open its file type.
 *
 * For each registered file type we navigate straight to a fixture file and assert
 * that the plugin's own main view mounted — a stable, plugin-specific selector, not
 * the shared CMS chrome. This guards the plugin-resolution / provider wiring that
 * later refactors (prompts 06/07) restructure: if a file type stops resolving to
 * its plugin, or a view crashes on mount, one of these cases goes red.
 *
 * One test walking the list rather than one test per type: opening a document is the whole of
 * what each case does, and a test of its own would pay for a browser context to do it in — a
 * second or so each, for twelve of them. Each type is a `test.step`, so a failure still names
 * the type it is in and the others still run.
 *
 * Fixtures live in e2e/data/files-template/ (seeded fresh per run by bin/start-env.sh).
 */

const TIMEOUT = 15000;


type PluginCase = {
    name: string;
    /** Fixture path relative to the DCMS root and the app base URL. */
    path: string;
    /** Stable selector proving this plugin's main view rendered. */
    selector: string;
    /** Document title the plugin sets once mounted.
     *  The template plugin renders an instantiation view and titles nothing, so it has none. */
    title?: string;
    highlightedToken?: string;
};

// Types with a distinctive main-view selector. `.cm-editor` is shared by the
// CodeMirror-based editors; the navigated extension + the document title
// (which each plugin's MainView sets from the file name) disambiguates them.
const cases: PluginCase[] = [
    { name: 'markdown (.md)', path: 'welcome.md', selector: '.configured-markdown-container', title: 'welcome' },
    { name: 'text (.txt)', path: 'smoke/sample.txt', selector: '.cm-editor', title: 'sample' },
    { name: 'Demo script (.demo.srt)', path: 'smoke/tour.demo.srt', selector: '[data-testid="demo-editor"] .cm-content', title: 'tour.demo.srt' },
    { name: 'tabular text (.csv)', path: 'smoke/rows.csv', selector: '.cm-editor', title: 'rows' },
    { name: 'code / JSON (.json)', path: 'smoke/data.json', selector: '.cm-editor', title: 'data' },
    { name: 'PowerShell (.ps1)', path: 'smoke/hello.ps1', selector: '.code-codemirror-editor .cm-content', title: 'hello.ps1', highlightedToken: 'Write-Output' },
    { name: 'Zsh (.zsh)', path: 'smoke/hello.zsh', selector: '.code-codemirror-editor .cm-content', title: 'hello.zsh', highlightedToken: 'echo' },
    { name: 'Windows batch (.cmd)', path: 'smoke/hello.cmd', selector: '.text-codemirror-editor .cm-content', title: 'hello.cmd' },
    { name: 'JSON Schema (.schema.json)', path: 'smoke/person.schema.json', selector: '.json-schema-editor .cm-editor', title: 'person' },
    { name: 'graph (.graph.json)', path: 'smoke/example.graph.json', selector: '.graph-canvas', title: 'example' },
    { name: 'criteria × options matrix (.cropt.json)', path: 'smoke/comparison.cropt.json', selector: '.cropt-table', title: 'comparison' },
    { name: 'architecture diagram (.arch.md)', path: 'smoke/diagram.arch.md', selector: '.archdia-svg', title: 'diagram' },
    // Must beat markdown-edit to the file: `.md` would otherwise swallow `.ttst.md`, and the
    // CodeMirror editor would mount instead of the script editor asserted here.
    { name: 'TTS script (.ttst.md)', path: 'smoke/narration.FR.ttst.md', selector: '.ttst-container', title: 'narration.FR' },
    { name: 'mindmap (.mmap.json)', path: 'folder-a/Mindmap.mmap.json', selector: '.mindmap-zoom-container', title: 'Mindmap' },
    // Titled with its extension, as the image and movie viewers title theirs: `extractName`
    // keeps it, and `manual.pdf` beside `manual.md` are two documents, not one name twice.
    { name: 'PDF (.pdf)', path: 'smoke/manual.pdf', selector: '.pdf-column-scroller', title: 'manual.pdf' },
    // An instantiation view rather than an editor canvas: its title heading is what proves it
    // mounted, matching the template-copy spec's convention.
    { name: 'template (.temp.md)', path: 'templates/Prompt.temp.md', selector: 'h1:has-text("Prompt")' },
    // Titled with its extension, like the image viewer: `extractName` keeps it.
    { name: 'SVG image (.svg)', path: 'smoke/drawing.svg', selector: '.svg-canvas', title: 'drawing.svg' },
];

test('opens every core file type', async ({ page }) => {
    // Ten documents in one test: long by design, not by accident.
    test.slow();

    for (const c of cases) {
        await test.step(`opens ${c.name}`, async () => {
            await page.goto(encodeURI(c.path));
            await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
            const view = page.locator(c.selector).first();
            await expect(view).toBeVisible({ timeout: TIMEOUT });
            if (c.title) await expect(page).toHaveTitle(c.title, { timeout: TIMEOUT });
            if (c.highlightedToken) {
                await expect(view.locator('span').filter({ hasText: c.highlightedToken })).toBeVisible({ timeout: TIMEOUT });
            }
        });
    }
});

test('opens graph JSON source in the shared editor', async ({ page }) => {
    await page.goto('smoke/example.graph.json');
    await expect(page.locator('.graph-canvas')).toBeVisible({ timeout: TIMEOUT });
    const controls = page.getByRole('group', { name: 'Diagram controls' });
    await expect(controls.getByRole('button', { name: 'Run algorithms' })).toHaveCount(0);
    await controls.getByRole('button', { name: 'Edit File (JSON)' }).click();
    const editor = page.locator('.graph-code-editor .code-codemirror-editor .cm-content');
    await expect(editor).toBeVisible({ timeout: TIMEOUT });
    await expect(editor).toContainText('alpha');
    await expect(controls.getByRole('button', { name: 'Download SVG' })).toHaveCount(0);

    await page.getByRole('button', { name: 'View Diagram' }).click();
    const canvas = page.locator('.graph-canvas');
    const diagram = canvas.locator('.graph-svg');
    const width = () => diagram.evaluate(svg => svg.getBoundingClientRect().width);
    const original = await width();
    await canvas.dispatchEvent('wheel', { ctrlKey: true, deltaY: -100 });
    await expect.poll(width).toBeCloseTo(original * 1.1, 0);
    await page.getByRole('button', { name: 'Zoom', exact: true }).dblclick();
    await expect.poll(width).toBeCloseTo(original);
});

test('runs the Graph algorithms configured in the file', async ({ page, request }) => {
    const path = 'smoke/strategy.graph.json';
    const graph = {
        size: { width: 400, height: 300 },
        nodes: [{ id: 'idea', title: 'Idea', x: 40, y: 60, values: { cost: 10, benefit: 40 } }],
        edges: [],
        algorithms: ['strategy'],
    };
    const updated = await request.put(`${workerApi()}/update?path=${encodeURIComponent(path)}`, {
        multipart: { file: { name: 'strategy.graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)) } },
    });
    expect(updated.ok()).toBeTruthy();

    await page.goto(path);
    const controls = page.getByRole('group', { name: 'Diagram controls' });
    await controls.getByRole('button', { name: 'Run algorithms' }).click();
    await controls.getByRole('button', { name: 'Edit File (JSON)' }).click();
    await expect(page.locator('.graph-code-editor .cm-content')).toContainText('"profitability": 30');
});

test('keeps the ArchDia controls with their diagram view and saves source edits', async ({ page, request }) => {
    const path = 'smoke/diagram.arch.md';
    await resetViewState();
    await restoreFixture(request, path);
    await page.goto(path);
    const controls = page.getByRole('group', { name: 'Diagram controls' });
    const methods = controls.getByRole('button', { name: 'Show methods' });
    await expect(methods).toHaveAttribute('aria-pressed', 'true');
    await methods.click();
    await expect(methods).toHaveAttribute('aria-pressed', 'false');
    await expect(controls.getByRole('button', { name: 'PlantUML layout' })).toBeVisible();
    await expect(controls.getByRole('button', { name: 'Treemap layout' })).toBeVisible();

    await controls.getByRole('button', { name: 'Edit File (Raw)' }).click();
    const source = page.locator('.archdia-code-editor .cm-content');
    await expect(source).toBeVisible();
    await expect(source).toContainText('Alpha Component');
    await expect(methods).toHaveCount(0);
    await expect(controls.getByRole('button', { name: 'Copy source' })).toBeVisible();
    await expect(controls.getByRole('button', { name: 'Paste file' })).toBeVisible();
    const original = await (await request.get(fileUrl(path))).text();
    await source.fill(original.replace('Alpha Component', 'Renamed Component'));
    await expect.poll(async () => (await request.get(fileUrl(path))).text()).toContain('Renamed Component');

    await source.press('Control+Home');
    await source.press('ArrowDown');
    await source.press('End');
    const header = source.locator('.cm-line').nth(1);
    for (const suffix of [' ', '  ']) {
        await source.press('Space');
        const expected = 'type: PLANTUML' + suffix;
        await expect.poll(async () => (await (await request.get(fileUrl(path))).text()).split('\n')[1]).toBe(expected);
        await expect(header).toHaveJSProperty('textContent', expected);
    }

    await controls.getByRole('button', { name: 'View Diagram' }).click();
    const diagram = page.locator('.archdia-svg');
    await expect(diagram).toContainText('Renamed Component');
    await expect(methods).toHaveAttribute('aria-pressed', 'false');
    await controls.getByRole('button', { name: 'Edit File (Raw)' }).click();
    await expect(header).toHaveJSProperty('textContent', 'type: PLANTUML  ');
    await controls.getByRole('button', { name: 'View Diagram' }).click();

    const { mode, background } = await diagram.evaluate(svg => ({
        mode: svg.classList.contains('archdia-theme-light') ? 'light' : 'dark',
        background: getComputedStyle(svg).backgroundColor,
    }));
    const nextMode = mode === 'light' ? 'dark' : 'light';
    await controls.getByRole('button', { name: `Switch to ${nextMode} theme` }).click();
    await expect(diagram).not.toHaveCSS('background-color', background);
    await expect(controls.getByRole('button', { name: `Switch to ${mode} theme` })).toBeVisible();
});

test('opens the criteria × options matrix and SVG source editors', async ({ page }) => {
    await page.goto('smoke/comparison.cropt.json');
    const views = page.getByRole('radiogroup', { name: 'Criteria × Options Matrix view' });
    // The theme sizes the icons. The group and each option supply the compact spacing.
    await expect(views).toHaveCSS('padding-inline', '2px');
    const option = views.locator('label').first();
    await expect(option).toHaveCSS('padding-inline', '6px');
    await expect(option).toHaveCSS('height', '20px');
    const matrix = views.getByRole('radio', { name: 'Criteria × Options Matrix', exact: true });
    await matrix.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'JSON source' })).toBeChecked();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('JSON source');
    await expect(page.locator('.code-codemirror-editor .cm-content')).toContainText('"criteria"');
    await page.keyboard.press('ArrowLeft');
    await expect(matrix).toBeChecked();
    await expect(page.locator('.cropt-table')).toBeVisible();

    await page.goto('smoke/drawing.svg');
    const svgView = page.locator('.svg-view-control');
    await svgView.getByText('Source', { exact: true }).click();
    await expect(page.locator('.code-codemirror-editor .cm-content')).toContainText('<svg');
    await svgView.getByText('Canvas', { exact: true }).click();
});

test('opens the criteria × options matrix documentation from the document tab bar', async ({ page }) => {
    await page.goto('smoke/comparison.cropt.json');
    const toolbar = page.getByTestId('tool-bar-center');
    const help = toolbar.getByRole('button', { name: 'Panel documentation' });
    await expect(help).toBeVisible({ timeout: TIMEOUT });
    await help.hover();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('Panel documentation');
    await help.click();
    await page.getByRole('menuitem', { name: 'Compare options and understand scores' }).click();
    const manual = page.getByRole('region', { name: 'User manual' });
    await expect(manual.getByRole('heading', { name: 'Scoring' })).toBeVisible();
    await expect(manual.getByRole('table')).toContainText('Out of the Box');
});

test('compares one profile and exports the adjusted requirements', async ({ page }) => {
    await page.goto('smoke/comparison.cropt.json');
    const toolbar = page.getByTestId('tool-bar-center');
    const matrix = page.locator('.cropt-table');
    const firstOption = matrix.getByRole('columnheader').nth(2);
    await expect(matrix.getByRole('columnheader', { name: 'Criteria', exact: true })).toBeVisible();
    await expect(matrix.getByRole('columnheader', { name: 'Requirement', exact: true })).toBeVisible();
    await expect(page.getByText('Team needs')).toBeVisible();
    await expect(matrix.getByRole('combobox')).toHaveCount(2);
    await expect(firstOption).toContainText('Option A');
    const description = matrix.getByText('First capability');
    await expect(description).toHaveCSS('font-size', '14px');
    await expect(description).toHaveCSS('opacity', '1');
    const requirement = matrix.getByRole('combobox', { name: 'Criterion Two requirement' });
    await requirement.click();
    await page.getByRole('option', { name: 'Must', exact: true }).click();
    await expect(firstOption).toContainText('Option B');

    const unannotated = matrix.getByRole('button', { name: 'Customization for Criterion One, Option B' });
    await unannotated.focus();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('Customization');
    await expect(unannotated).not.toHaveAttribute('title');

    const exportButton = toolbar.getByRole('button', { name: 'Export SVG' });
    await exportButton.focus();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('Export SVG');
    const downloading = page.waitForEvent('download');
    await exportButton.click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('criteria-options-matrix.svg');
    const svg = await readFile((await download.path())!, 'utf8');
    expect(svg).toContain('>Criteria<');
    expect(svg).toContain('>Requirement<');
    expect(svg.indexOf('>Option B<')).toBeLessThan(svg.indexOf('>Option A<'));
    expect(svg).toContain('>32<');
});
