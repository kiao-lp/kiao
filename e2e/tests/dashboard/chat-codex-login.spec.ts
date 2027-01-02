import { test, expect, resetViewState, flushViewState } from '../harness';
import { chooseConversationAgent } from '../conversationAgents';
import { contrast } from '../contrast';

// Stand in for the CLI/account boundary. This covers the real plugin, toolbar and
// HTTP client without changing the host's credentials or sending a model request.
test('Codex opens Usage before a signed-out conversation and offers device login', async ({ page }) => {
    await resetViewState();
    let signedIn = false;
    let approved = false;
    let creates = 0;
    let authReads = 0;
    const publication = {
        agentId: 'coder', name: 'Coder', harness: 'codex', model: 'codex-model',
        version: '1.0.0', commit: 'a'.repeat(40), publishedAt: '2026-10-18T00:00:00Z',
    };
    const conversation = {
        agentVersion: publication,
        id: 'conv-1800000000000-abcd', title: 'New conversation', folder: 'works', harness: 'codex',
        model: 'codex-model', effort: 'medium', permissionMode: 'bypassPermissions',
        thinking: true, running: false, pinned: false, archived: false, messageCount: 0,
        createdAt: '2026-10-18T00:00:00Z', updatedAt: '2026-10-18T00:00:00Z',
    };
    await page.route('**/api/agentic/agents', route => route.fulfill({ json: {
        agents: [{ id: publication.agentId, name: publication.name, harnesses: ['codex'], published: { ...publication, harnesses: ['codex'] } }],
    } }));
    const modes = [{ value: 'bypassPermissions', label: 'Bypass permissions' }];
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        models: [], efforts: [], permissionModes: modes, defaultHarness: 'codex',
        harnesses: [{
            value: 'codex', label: 'Codex',
            models: [{ value: 'codex-model', label: 'Codex model' }],
            efforts: [{ value: 'medium', label: 'Medium' }], permissionModes: modes,
            login: { methods: ['device', 'api-key'], enabled: true, hostCommand: 'codex login --device-auth' },
        }],
    } }));
    await page.route('**/hybridflow-runner/auth/status?harness=codex', route => {
        authReads++;
        return route.fulfill({ json: { loggedIn: signedIn, loginEnabled: true } });
    });
    await page.route('**/hybridflow-runner/auth/codex/login/start', route => route.fulfill({ json: {
        ok: true, url: 'https://auth.openai.com/codex/device', userCode: 'ABCD-EFGHI',
    } }));
    await page.route('**/hybridflow-runner/auth/codex/login/status', route => {
        if (approved) signedIn = true;
        return route.fulfill({ json: { pending: !approved, ok: approved } });
    });
    await page.route('**/hybridflow-runner/conversations', route => {
        if (route.request().method() === 'POST') {
            creates++;
            return route.fulfill({ status: 201, json: conversation });
        }
        return route.fulfill({ json: [] });
    });
    await page.route(`**/hybridflow-runner/conversations/${conversation.id}`, route => route.fulfill({
        json: { ...conversation, messages: [] },
    }));

    try {
        await page.goto('works');
        await expect(page.getByTestId('tool-bar-center')).toBeVisible();
        if (!await page.getByTestId('tool-bar-side-right').count()) {
            await page.getByTestId('bar-toggle-right').click();
        }
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.mouse.move(0, 0);
        await chooseConversationAgent(page, publication.name);
        const usage = page.getByRole('region', { name: 'Codex', exact: true });
        await expect(usage).toBeVisible();
        expect(creates).toBe(0);
        expect(authReads).toBe(1);

        await usage.getByRole('button', { name: 'Log in to Codex' }).click();
        const dialog = page.getByRole('dialog', { name: 'Log in to Codex' });
        await expect(dialog.getByText('ABCD-EFGHI')).toBeVisible();
        const signIn = dialog.getByRole('link', { name: 'Open the sign-in page' });
        const signInUrl = 'https://auth.openai.com/codex/device';
        await expect(signIn).toHaveAttribute('href', signInUrl);
        await page.mouse.move(0, 0);
        const { color, backgroundColor } = await signIn.evaluate(link => {
            const style = getComputedStyle(link);
            return { color: style.color, backgroundColor: style.backgroundColor };
        });
        expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);

        // Chromium masks visited colors in getComputedStyle. Compare the painted button instead.
        const session = await page.context().newCDPSession(page);
        await session.send('DOM.enable');
        await session.send('CSS.enable');
        const { root } = await session.send('DOM.getDocument');
        const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: `a[href="${signInUrl}"]` });
        const unvisited = await signIn.screenshot({ animations: 'disabled' });
        await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['visited'] });
        const visited = await signIn.screenshot({ animations: 'disabled' });
        await session.detach();
        expect(visited.equals(unvisited), 'visiting the URL preserves the sign-in button appearance').toBe(true);
        approved = true;
        await expect(dialog).not.toBeVisible();

        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.mouse.move(0, 0);
        await chooseConversationAgent(page, publication.name);
        await expect.poll(() => creates).toBe(1);
        await expect(page.locator('.chat-conversation-select')).toContainText('New conversation');

        // An existing conversation is checked again; a missing login must not send its prompt.
        signedIn = false;
        const prompt = page.getByRole('textbox', { name: 'Message for the agent' });
        await prompt.fill('Review this folder');
        await page.getByRole('button', { name: /Send$/ }).click();
        await expect(usage).toBeVisible();
        expect(creates).toBe(1);
        expect(authReads).toBe(3);
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await expect(prompt).toHaveValue('Review this folder');
    } finally {
        await page.keyboard.press('Escape');
        await flushViewState(page);
        await resetViewState();
    }
});
