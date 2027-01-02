import { test, expect, resetViewState, flushViewState, workerApi } from '../harness';
import { chooseConversationAgent, openFixtureChat, publishTestAgent, removeTestAgent } from '../conversationAgents';

test.skip(process.env.E2E_CLAUDE_PERMISSIONS !== '1', 'requires the controlled Claude protocol fixture');

test('a form survives a reload and resumes the conversation with an answer or dismissal', async ({ page, request }) => {
    const folder = 'conversation-forms';
    await resetViewState();
    await request.post(`${workerApi()}/createFolder?path=${folder}`);
    const agent = await publishTestAgent(request, { name: 'Form agent', harness: 'claude' });
    let url: string | undefined;
    try {
        await openFixtureChat(page, folder);
        const created = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/hybridflow-runner/conversations'));
        await chooseConversationAgent(page, agent.name, 'Claude Code / haiku');
        url = `${workerApi()}/hybridflow-runner/conversations/${(await (await created).json()).id}`;
        const read = async () => (await request.get(url!)).json();
        const ask = async () => {
            await page.locator('.chat-textarea').fill('fixture:form');
            await page.getByRole('button', { name: /Send$/ }).click();
            await expect(page.getByRole('button', { name: 'Send answer' })).toBeEnabled({ timeout: 15000 });
        };
        await ask();
        const before = await read();
        expect(before.running).toBe(false);
        expect(before.pendingFormId).toBeTruthy();
        await flushViewState(page);
        await page.reload();
        const name = page.getByRole('textbox', { name: /Reviewer name/ });
        await expect(name).toHaveValue('Lee');
        await expect(page.getByText('Who should review?', { exact: true })).toHaveCount(1);
        await name.fill('A');
        await page.getByRole('button', { name: 'Send answer' }).click();
        await expect(page.getByRole('alert').filter({ hasText: 'at least 2' })).toBeVisible();
        await name.fill('Ada');
        await page.getByRole('button', { name: 'Send answer' }).click();
        await expect(page.getByText('Assigned to Ada at priority 2.', { exact: true })).toBeVisible();
        const after = await read();
        expect(after.pendingFormId).toBeFalsy();
        expect(after.messages.filter((entry: { formReplyTo?: string }) => entry.formReplyTo === before.pendingFormId)).toHaveLength(1);
        await expect(page.locator('.chat-message--user').last()).toContainText('"name": "Ada"');
        await ask();
        await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
        await expect(page.getByText('Review skipped.', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Send answer' })).toHaveCount(0);
        await expect(page.locator('.chat-message--user').last()).toHaveText('Form dismissed.');
    } finally {
        if (url) await request.delete(url);
        await request.delete(`${workerApi()}/delete?path=${folder}`);
        await removeTestAgent(request, agent.id);
        await resetViewState();
    }
});
