import { test, expect } from '../harness';

const tools = [
    ['Agentic resources', 'hybridflow-ui-agents'],
    ['Execution profiles', 'container-profiles'],
    ['Configuration', 'toolbox'],
    ['Credential Store', 'credential-store'],
    ['Codex (harness)', 'harness-models-codex'],
    ['Claude Code (harness)', 'harness-models-claude'],
    ['Runners', 'hybridflow-ui-runners'],
    ['Tags', 'tags'],
] as const;

test.beforeEach(async ({ context }) => {
    await context.route('**/hybridflow-runner/harness-models', route => route.fulfill({ json: [
        { value: 'codex', label: 'Codex' },
        { value: 'claude', label: 'Claude' },
    ] }));
});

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
