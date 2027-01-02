import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, workerApi, type Page } from '../harness';

test.use({ serviceWorkers: 'block' });

const original = 'hello world\nshared one\nshared two\nshared three\nshared four\nlast original\n';
const working = original.replace('world', 'earth').replace('last original', 'last changed');
const longOriginal = Array.from({ length: 200 }, (_, i) => i === 40
    ? `wrapped line ${'long text '.repeat(50)}`
    : `shared line ${String(i).padStart(3, '0')}`).join('\n');
const longWorking = longOriginal.replace('shared line 010',
    `${Array.from({ length: 20 }, (_, i) => `inserted line ${i}`).join('\n')}\nshared line 010`)
    .replace('shared line 120', 'edited line 120');

let repo: string;
let folder: string;

test.beforeEach(async ({ page, request }) => {
    const response = await request.get(`${workerApi()}/storeInfo`);
    expect(response.ok()).toBeTruthy();
    const { rootPath: dcmsRoot } = await response.json();
    expect(dcmsRoot).toMatch(/\/kiao-e2e-/);
    repo = mkdtempSync(join(dcmsRoot, 'git-diff-'));
    folder = repo.slice(dcmsRoot.length + 1);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git('init', '--quiet');
    writeFileSync(join(repo, 'compare.txt'), original);
    writeFileSync(join(repo, 'long.txt'), longOriginal);
    writeFileSync(join(repo, 'deleted.txt'), 'removed file\n');
    writeFileSync(join(repo, 'other.md'), '# Other document\n');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'fixture');
    writeFileSync(join(repo, 'compare.txt'), working);
    writeFileSync(join(repo, 'long.txt'), longWorking);
    writeFileSync(join(repo, 'added.txt'), 'added file\n');
    git('rm', '--quiet', 'deleted.txt');
    await page.route(/\/api\/files\/config\/dashboard-view-state(?:-small)?\.json$/, route => route.fulfill({ json: {
        version: 1,
        global: { toolBars: {
            off: [], width: {},
            placement: { git: 'left', 'file-navigation-tree': 'right' },
            selected: { left: 'git', right: 'file-navigation-tree' },
        } },
        folders: {}, files: {},
    } }));
});

const diffButton = (page: Page, name: string) => page.getByRole('button', { name: `Open diff for ${name}` });

const openDiff = async (page: Page, name = 'compare.txt') => {
    await page.goto(`${folder}/compare.txt`);
    await diffButton(page, name).click();
    const panel = page.getByTestId('central-panel-git-diff');
    await expect(panel.locator('.cm-mergeView')).toBeVisible();
    return panel;
};

test('highlights characters, updates the diff while typing, saves and opens the file', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const panel = await openDiff(page);
    const index = panel.getByRole('textbox', { name: 'Staged pane' });
    const tree = panel.getByRole('textbox', { name: 'Working tree pane' });
    await expect(index).toHaveAttribute('contenteditable', 'false');
    await expect(tree).toHaveAttribute('contenteditable', 'true');
    await expect(panel.locator('.cm-merge-a .cm-changedText').first()).toHaveText('world');
    await expect(panel.locator('.cm-merge-b .cm-changedText').first()).toHaveText('earth');
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('– / 2');
    await expect(panel.getByRole('button', { name: /save/i })).toBeDisabled();

    await tree.fill(original);
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('no change');
    await expect(panel.getByRole('button', { name: 'Next change' })).toBeDisabled();
    await expect(panel.locator('.cm-changedText')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /save/i })).toBeEnabled();

    await page.getByTestId(`nav-item-${folder}/other.md`).click();
    await expect(page).toHaveURL(new RegExp(`/${folder}/other\\.md$`));
    await expect(panel.locator('.cm-merge-b .cm-line')).toHaveText(original.split('\n'));
    await expect(panel.getByRole('button', { name: /save/i })).toBeEnabled();
    await panel.getByRole('button', { name: /reload/i }).click();
    await expect(panel.locator('.cm-merge-b .cm-line')).toHaveText(original.split('\n'));
    await expect(panel.getByRole('button', { name: /save/i })).toBeEnabled();
    await tree.press('ControlOrMeta+s');
    await expect(panel.getByRole('button', { name: /save/i })).toBeDisabled();
    expect(await (await request.get(`${workerApi()}/git/working?folder=${folder}&path=compare.txt`)).text()).toBe(original);
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('no change');

    await panel.getByRole('button', { name: 'Open file' }).click();
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/${folder}/compare\\.txt$`));
    expect(errors).toEqual([]);
});

test('navigates changes with buttons and F7, wrapping in both directions', async ({ page }) => {
    const panel = await openDiff(page);
    const counter = panel.locator('.git-diff-hunk-counter');
    await panel.getByRole('button', { name: 'Previous change' }).click();
    await expect(counter).toHaveText('2 / 2');
    await panel.getByRole('button', { name: 'Next change' }).click();
    await expect(counter).toHaveText('1 / 2');
    await panel.getByRole('textbox', { name: 'Working tree pane' }).focus();
    await page.keyboard.press('F7');
    await expect(counter).toHaveText('2 / 2');
    await page.keyboard.press('F7');
    await expect(counter).toHaveText('1 / 2');
    await page.keyboard.press('Shift+F7');
    await expect(counter).toHaveText('2 / 2');
    await page.getByTestId('central-panel-git-diff-close').click();
    await expect(panel).toHaveCount(0);
    await diffButton(page, 'compare.txt').click();
    await expect(counter).toHaveText('– / 2');
});

test('keeps wrapped unchanged lines aligned while scrolling from either pane and navigating', async ({ page }) => {
    const panel = await openDiff(page, 'long.txt');
    const scroller = panel.locator('.cm-mergeView');
    await expect.poll(() => scroller.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    const assertAligned = async (step: string) => {
        await expect.poll(() => panel.evaluate(element => {
            // The fixture has unique lines. CodeMirror renders only a window of each document.
            const right = new Map([...element.querySelectorAll('.cm-merge-b .cm-line')].map(line => [line.textContent, line]));
            let pairs = 0;
            for (const line of element.querySelectorAll('.cm-merge-a .cm-line')) {
                const match = right.get(line.textContent);
                if (!match) continue;
                pairs++;
                const leftTop = line.getBoundingClientRect().top;
                const rightTop = match.getBoundingClientRect().top;
                if (Math.abs(leftTop - rightTop) >= 2) return { line: line.textContent, leftTop, rightTop };
            }
            return pairs > 5 ? null : { pairs };
        }), { message: `Unchanged lines should align after ${step}` }).toBeNull();
    };
    await panel.locator('.cm-merge-a').hover();
    await page.mouse.wheel(0, 900);
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await assertAligned('scrolling down in the staged pane');
    // At this width an extra gutter in one pane changes the number of wrapped rows.
    await page.setViewportSize({ width: 1200, height: 720 });
    await expect(panel.locator('.cm-merge-a .cm-line').filter({ hasText: 'wrapped line' })).toBeInViewport();
    await assertAligned('resizing with the wrapped line in view');
    const before = await scroller.evaluate(element => element.scrollTop);
    await panel.locator('.cm-merge-b').hover();
    await page.mouse.wheel(0, -300);
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeLessThan(before);
    await assertAligned('scrolling up in the working tree');
    await panel.getByRole('button', { name: 'Next change' }).click();
    await panel.getByRole('button', { name: 'Next change' }).click();
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('2 / 2');
    await expect(panel.locator('.cm-merge-a .cm-line').filter({ hasText: 'shared line 120' })).toBeInViewport();
    await assertAligned('jumping to the second change');
});

test('compares added and deleted files with an empty pane', async ({ page }) => {
    const panel = await openDiff(page, 'added.txt');
    await expect(panel.getByRole('textbox', { name: 'Staged pane' })).toHaveText('');
    await expect(panel.getByRole('textbox', { name: 'Working tree pane' })).toContainText('added file');
    await panel.getByRole('button', { name: 'Next change' }).click();
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('1 / 1');
    await diffButton(page, 'deleted.txt').click();
    await expect(panel.getByRole('textbox', { name: 'Head pane' })).toContainText('removed file');
    await expect(panel.getByRole('textbox', { name: 'Staged pane' })).toHaveText('');
    await panel.getByRole('button', { name: 'Previous change' }).click();
    await expect(panel.locator('.git-diff-hunk-counter')).toHaveText('1 / 1');
});

test('opens separate diffs for the staged and unstaged changes to one file', async ({ page }) => {
    const staged = original.replace('world', 'earth');
    const file = join(repo, 'compare.txt');
    writeFileSync(file, staged);
    execFileSync('git', ['add', '--', 'compare.txt'], { cwd: repo });
    writeFileSync(file, working);

    await page.goto(`${folder}/compare.txt`);
    const rowIn = (section: string) => page.locator('.git-section')
        .filter({ has: page.getByRole('button', { name: section, exact: true }) })
        .getByRole('button', { name: 'Open diff for compare.txt' });
    const panel = page.getByTestId('central-panel-git-diff');
    const head = panel.getByRole('textbox', { name: 'Head pane' });
    const index = panel.getByRole('textbox', { name: 'Staged pane' });
    const tree = panel.getByRole('textbox', { name: 'Working tree pane' });
    const counter = panel.locator('.git-diff-hunk-counter');

    await rowIn('Staged Changes').click();
    await expect(head.locator('.cm-line')).toHaveText(original.split('\n'));
    await expect(index.locator('.cm-line')).toHaveText(staged.split('\n'));
    await expect(index).toHaveAttribute('contenteditable', 'false');
    await expect(panel.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(counter).toHaveText('– / 1');

    await rowIn('Changes').click();
    await expect(index.locator('.cm-line')).toHaveText(staged.split('\n'));
    await expect(tree.locator('.cm-line')).toHaveText(working.split('\n'));
    await expect(tree).toHaveAttribute('contenteditable', 'true');
    await expect(counter).toHaveText('– / 1');

    const draft = working.replace('last changed', 'last draft');
    await tree.fill(draft);
    await rowIn('Staged Changes').click();
    await expect(head.locator('.cm-line')).toHaveText(original.split('\n'));
    await expect(index.locator('.cm-line')).toHaveText(staged.split('\n'));
    await rowIn('Changes').click();
    await expect(tree.locator('.cm-line')).toHaveText(draft.split('\n'));
    await expect(panel.getByRole('button', { name: 'Save' })).toBeEnabled();
});

test('reveals file actions on hover and Tab in both Git sections', async ({ page }) => {
    await page.goto(`${folder}/compare.txt`);
    const panel = page.getByTestId('central-panel-git-diff');

    for (const { file, key, status, action, before } of [
        { file: 'deleted.txt', key: 'Enter', status: 'Deleted', action: 'Unstage changes', before: 'Unstage all changes' },
        { file: 'compare.txt', key: 'Space', status: 'Modified', action: 'Stage changes', before: 'More actions' },
    ]) {
        const open = diffButton(page, file);
        const row = page.locator('.git-file-row').filter({ has: open });
        const badge = row.getByRole('button', { name: status, exact: true });
        const actions = row.locator('.git-file-actions');
        const index = row.getByRole('button', { name: action, exact: true });
        const tooltip = (name: string) => page.getByRole('tooltip').filter({ hasText: name }).locator('strong');

        await expect(actions).toHaveCSS('opacity', '0');
        const restingWidth = (await open.boundingBox())?.width;
        await badge.hover();
        await expect(tooltip(status)).toBeVisible();
        await expect(actions).toHaveCSS('opacity', '1');
        expect((await open.boundingBox())?.width).toBe(restingWidth);
        await index.hover();
        await expect(tooltip(action)).toBeVisible();
        await expect(badge).not.toHaveAttribute('title');
        await expect(index).not.toHaveAttribute('title');

        await page.mouse.move(0, 0);
        await expect(actions).toHaveCSS('opacity', '0');
        await page.locator('.git-panel').getByRole('button', { name: before, exact: true }).focus();
        await page.keyboard.press('Tab');
        await expect(open).toBeFocused();
        await expect(actions).toHaveCSS('opacity', '1');
        if (action === 'Stage changes') await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(badge).toBeFocused();
        await expect(tooltip(status)).toBeVisible();
        await page.keyboard.press('Shift+Tab');
        await expect(index).toBeFocused();
        await expect(tooltip(action)).toBeVisible();

        if (action === 'Stage changes') {
            await page.keyboard.press('Shift+Tab');
            await expect(row.getByRole('button', { name: 'Discard changes' })).toBeFocused();
            await page.keyboard.press('Enter');
            const confirmation = page.getByRole('dialog', { name: 'Discard changes?' });
            await expect(confirmation).toContainText(file);
            await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(confirmation).toBeHidden();
        }

        await expect(panel).toHaveCount(0);
        await open.press(key);
        await expect(panel.locator('.cm-mergeView')).toBeVisible();
        await page.getByTestId('central-panel-git-diff-close').click();
        await expect(panel).toHaveCount(0);
        await page.mouse.move(0, 0);
    }
});

test.describe('Git changes with touch input', () => {
    test.use({ hasTouch: true, viewport: { width: 660, height: 800 } });

    test('shows status help, opens the diff and stages or unstages on tap', async ({ page }) => {
        await page.goto(`${folder}/compare.txt`);
        const open = diffButton(page, 'added.txt');
        const row = page.locator('.git-file-row').filter({ has: open });
        const panel = page.getByTestId('central-panel-git-diff');

        for (const { status, action } of [
            { status: 'Untracked', action: 'Stage changes' },
            { status: 'Added', action: 'Unstage changes' },
        ]) {
            const index = row.getByRole('button', { name: action, exact: true });
            await expect(row.locator('.git-file-actions')).toHaveCSS('opacity', '1');
            await expect(index).toHaveCSS('min-width', '32px');
            await row.getByRole('button', { name: status, exact: true }).tap();
            await expect(page.getByRole('tooltip').filter({ hasText: status }).locator('strong')).toBeVisible();
            await expect(panel).toHaveCount(0);
            await open.tap();
            await expect(panel.locator('.cm-mergeView')).toBeVisible();
            await page.getByTestId('central-panel-git-diff-close').tap();
            await index.tap();
            await expect(index).toHaveCount(0);
            await expect(panel).toHaveCount(0);
        }
        await expect(row.getByRole('button', { name: 'Stage changes', exact: true })).toBeEnabled();
    });
});
