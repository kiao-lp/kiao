import { test, expect, resetViewState, workerApi } from '../harness';
import { openFixtureChat, chooseConversationAgent, publishTestAgent, removeTestAgent } from '../conversationAgents';
import { contrast } from '../contrast';

test.skip(process.env.E2E_CLAUDE_PERMISSIONS !== '1', 'requires the controlled Claude protocol fixture');

test('guides a search, revokes a proposal and lets the user perform a gesture', async ({ page, request }, testInfo) => {
    await resetViewState();
    const agent = await publishTestAgent(request, { name: 'Dashboard guide', harness: 'claude' });
    let id: string | undefined;
    try {
        await openFixtureChat(page, 'search');
        const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/hybridflow-runner/conversations'));
        await chooseConversationAgent(page, agent.name, 'Claude Code / haiku');
        id = (await (await created).json()).id;
        const toggle = page.getByRole('switch', { name: 'Share browser' });
        const guide = page.getByRole('region', { name: 'Browser sharing' });
        const send = async (prompt: string) => {
            await expect(toggle).not.toBeChecked();
            await expect(toggle).toBeEnabled();
            await expect(toggle).not.toHaveAttribute('title');
            await toggle.click();
            await expect(toggle).toBeChecked();
            await page.locator('.chat-textarea').fill(prompt);
            await page.getByRole('button', { name: 'Send', exact: true }).click();
        };
        await send('fixture:browser');
        await expect(guide).toContainText('Open file search from Tools', { timeout: 15000 });
        await guide.getByRole('button', { name: 'Pause sharing' }).click();
        await expect(guide).toContainText('Sharing paused');
        await guide.getByRole('button', { name: 'Resume sharing' }).click();
        await expect(guide).toContainText('Open file search from Tools');
        await expect(guide.getByRole('button', { name: 'Continue' })).toBeEnabled();
        await page.screenshot({ path: testInfo.outputPath('guide.png') });
        await guide.getByRole('button', { name: 'Continue' }).click();
        await expect(guide).toContainText('Ctrl+Shift+F');
        await page.keyboard.press('Control+Shift+F');
        const dialog = page.getByRole('dialog', { name: 'Search files' });
        const search = dialog.getByRole('textbox', { name: 'Search', exact: true });
        await expect(search).toBeFocused();
        // “I’m done” triggers an immediate observation. A focused field in a transparent dialog is still excluded.
        await expect(dialog).toHaveCSS('opacity', '1');
        await guide.getByRole('button', { name: 'I’m done' }).click();
        await expect(guide).toContainText('alpha beta');
        await expect(search).toHaveValue('');
        await expect(guide.getByRole('button', { name: 'Replace text' })).toBeEnabled();
        await dialog.getByRole('button', { name: 'Cancel' }).click({ trial: true });
        await page.screenshot({ path: testInfo.outputPath('replace.png') });
        await guide.getByRole('button', { name: 'Replace text' }).click();
        await expect(search).toHaveValue('alpha beta');
        await expect(guide).toContainText('Show the matching files');
        await guide.getByRole('button', { name: 'Allow click' }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('central-panel-file-search-results')).toContainText('alpha-beta.md');
        await expect(guide).toContainText('The results show');
        await guide.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByText('Search demonstrated.', { exact: true })).toBeVisible();
        await expect(guide).toBeHidden();
        await send('fixture:browser-cancel');
        await expect(guide.getByRole('button', { name: 'Allow click' })).toBeVisible({ timeout: 15000 });
        await page.keyboard.press('Escape');
        await expect(guide).toBeHidden();
        await expect(toggle).not.toBeChecked();
        await expect(page.getByText('Sharing stopped.', { exact: true })).toBeVisible();
        await expect(page.getByRole('menuitem', { name: /^Search\b/ })).toBeHidden();
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1024, height: 600 });
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.locator('.ant-dropdown-menu:visible').getByText('Theme', { exact: true }).hover();
        await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await send('fixture:browser-manual');
        await expect(guide).toContainText('Try opening Tools yourself.', { timeout: 15000 });
        const allow = guide.getByRole('button', { name: 'Allow click' });
        await expect(allow).toBeEnabled();
        expect(await allow.evaluate(button => parseFloat(getComputedStyle(button).fontSize))).toBeGreaterThanOrEqual(14);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        const colors = await guide.evaluate(el => {
            const style = getComputedStyle(el);
            return { ink: style.color, paper: style.backgroundColor };
        });
        expect(contrast(colors.ink, colors.paper)).toBeGreaterThanOrEqual(4.5);
        await page.screenshot({ path: testInfo.outputPath('manual-dark.png') });
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await expect(guide).toBeHidden();
        await expect(page.getByRole('menuitem', { name: /^Search\b/ })).toBeVisible();
        await expect(page.getByText('You opened Tools.', { exact: true })).toBeVisible();
    } finally {
        if (id) await request.delete(workerApi() + '/hybridflow-runner/conversations/' + id);
        await removeTestAgent(request, agent.id);
        await resetViewState();
    }
});
