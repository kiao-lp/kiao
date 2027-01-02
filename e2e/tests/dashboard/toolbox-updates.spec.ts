import { test, expect } from '../harness';

test('keeps one component update action in view on a narrow panel', async ({ page }) => {
    await page.route('**/toolbox', route => route.fulfill({ json: {
        enabled: true, platform: 'debian', prefix: '/toolbox', strict: false,
        components: [{ id: 'python', title: 'Python 3.12', role: 'Run Python projects', channel: 'uv-python',
            kind: 'runtime', state: 'installed', version: '3.12.9', canInstall: true, checksUpdates: true }],
    } }));
    await page.route('**/toolbox/updates', route => route.fulfill({ json: { python: { version: '3.12.10' } } }));
    await page.goto('works');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Extensions and Components…' }).click();
    const row = page.getByTestId('toolbox-row-python');
    await expect(row).toContainText('Version 3.12.10 available');
    await page.setViewportSize({ width: 420, height: 800 });
    const update = row.getByRole('button', { name: /Update/ });
    await expect(update).toHaveCount(1);
    await expect(update).toHaveAccessibleName('Update Python 3.12');
    await update.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Update Python 3.12');
    expect(await row.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect(await update.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(420);
});
