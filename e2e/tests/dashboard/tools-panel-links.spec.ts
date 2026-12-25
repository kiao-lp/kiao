import { test, expect, flushViewState, resetViewState } from '../harness';

const tools = [
    ['Agentic resources', 'hybridflow-ui-agents'],
    ['Execution profiles', 'container-profiles'],
    ['Extensions and Components', 'toolbox'],
    ['Credential Store', 'credential-store'],
    ['Runners', 'hybridflow-ui-runners'],
    ['Tags', 'tags'],
] as const;

for (const [title, id] of tools) {
    test(`opens ${title} from a copied address`, async ({ page, context, baseURL }) => {
        const initial = new URL('works?view=compact#heading', baseURL);
        await page.goto(initial.href);
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: `${title}…` }).click();
        await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();

        const address = new URL(initial);
        address.searchParams.set('tool', id);
        await expect(page).toHaveURL(address.href);

        const newTab = await context.newPage();
        await newTab.goto(page.url());
        const restored = newTab.getByRole('dialog', { name: title, exact: true });
        await expect(restored).toBeVisible();
        await expect(newTab).toHaveURL(address.href);
        await restored.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(restored).toHaveCount(0);
        await expect(newTab).toHaveURL(initial.href);
    });
}

test('opens each harness setting from Usage and restores a copied address', async ({ page, context, baseURL }) => {
    const harnesses = [
        { value: 'claude', label: 'Claude', title: 'Claude Code (harness)', id: 'harness-models-claude' },
        { value: 'codex', label: 'Codex', title: 'Codex (harness)', id: 'harness-models-codex' },
        { value: 'muse', label: 'Muse', title: 'Muse (harness)', id: 'harness-models-muse' },
        { value: 'vibe', label: 'Mistral Vibe', title: 'Mistral Vibe (harness)', id: 'harness-models-vibe' },
        { value: 'pi', label: 'Pi (Harness)', title: 'Pi (harness)', id: 'harness-profiles' },
    ];
    const offered = harnesses.map(({ value, label }) => ({ value, label }));
    await context.route('**/hybridflow-runner/harness-models', route => route.fulfill({ json: offered }));
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        models: [], efforts: [], permissionModes: [], harnesses: offered,
    } }));

    await resetViewState();
    const initial = new URL('works?view=compact#heading', baseURL);
    try {
        await page.setViewportSize({ width: 800, height: 840 });
        await page.goto(initial.href);
        await expect(page.getByTestId('tool-bar-center')).toBeVisible();
        const showLeft = page.getByRole('button', { name: 'Show the left column', exact: true });
        if (await showLeft.isVisible()) await showLeft.click();
        await expect(page.getByTestId('tool-bar-side-left')).toBeVisible();
        await page.getByRole('tab', { name: 'Usage', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Configure Codex (harness)', exact: true })).toBeVisible();
        const toolsMenu = page.getByRole('button', { name: 'Tools', exact: true });
        await toolsMenu.click();
        await expect(page.getByRole('menuitem', { name: 'Extensions and Components…' })).toBeVisible();
        await expect(page.getByRole('menuitem', { name: /\(harness\)…$/i })).toHaveCount(0);
        await toolsMenu.press('Escape');

        for (const { title, label, id } of harnesses) {
            const section = page.getByRole('region', { name: label, exact: true });
            const settings = section.getByRole('button', { name: `Configure ${title}`, exact: true });
            await expect(settings).toHaveText('');
            const address = new URL(initial);
            address.searchParams.set('tool', id);
            await settings.focus();
            const tooltip = page.getByRole('tooltip').filter({ hasText: `Configure ${title}` });
            await expect(tooltip.locator('strong')).toHaveText(`Configure ${title}`);
            expect(await settings.evaluate(node => node.closest('[title]'))).toBeNull();
            await settings.press('Enter');
            const dialog = page.getByRole('dialog', { name: title, exact: true });
            await expect(dialog).toBeVisible();
            await expect(page).toHaveURL(address.href);
            if (id === 'harness-profiles') {
                const newTab = await context.newPage();
                await newTab.goto(page.url());
                await expect(newTab.getByRole('dialog', { name: title, exact: true })).toBeVisible();
                await newTab.close();
            }
            await dialog.getByRole('button', { name: 'Close', exact: true }).click();
            await expect(page).toHaveURL(initial.href);
        }
    } finally {
        await flushViewState(page);
        await resetViewState();
    }
});
