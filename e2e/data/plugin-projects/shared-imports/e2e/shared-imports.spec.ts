import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('an external plugin uses the shell route and loads a shared kit on demand', async ({ page }) => {
    // Other plugins in the assembly can import doc-id at startup.
    await page.route('**/api/files/config/dashboard.json', route =>
        route.fulfill({ json: { plugins: ['shared-imports'] } }));
    const requests: string[] = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await page.goto('shared-imports/example');
    const button = page.getByRole('button', { name: 'Generate ID for example' });
    await expect(button).toBeVisible();

    const kit = '/dashboard/runtime/kit-doc-id.js';
    expect(requests).not.toContain(kit);
    await button.click();
    await expect(page.locator('output')).toHaveText(/^[a-z0-9]{22}$/);
    if (process.env.E2E_BUILT === '1') expect(requests).toContain(kit);
});
