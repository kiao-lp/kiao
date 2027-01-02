import { resolve } from 'node:path';
import { test, expect, workerApi, resetViewState, flushViewState, Page } from '../harness';
import { chooseConversationAgent, publishTestAgent, removeTestAgent } from '../conversationAgents';

const api = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${workerApi()}/hybridflow-runner${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.ok, await response.clone().text()).toBeTruthy();
    return response.status === 204 ? null : response.json();
};
const fakePi = resolve(__dirname, '../../../operation/worker/internal/hybridflow-runner/harnesses/pi/testdata/fake-pi.mjs');
const profile = (id: string, name: string, provider: string) => ({
    id, name, revision: 0, installationId: 'fixture', defaultModel: `${provider}/shared-model`, defaultEffort: 'off', mcpServers: null,
    connections: [{ provider, api: 'openai-completions', baseUrl: `http://127.0.0.1/${id}/v1`, secretRef: `private:${id}`,
        models: [{ id: 'shared-model', reasoning: true, input: ['text', 'image'], contextWindow: 10000, maxTokens: 1024 }] }],
});
const seed = async () => {
    await api('/profile-secrets/pi-a', 'PUT', { value: 'fixture-key-A' });
    await api('/profile-secrets/pi-b', 'PUT', { value: 'fixture-key-B' });
    await api('/profiles', 'PUT', { version: 1, installations: [{ id: 'fixture', engine: 'pi', version: '1.7.0', path: fakePi, protocol: 'pi-rpc-1.7', external: true }],
        profiles: [profile('pi-a', 'Pi account A', 'openai'), profile('pi-b', 'Pi account B', 'deepseek')] });
};
const tab = async (page: Page, name: string) => {
    await expect(page.getByTestId('tool-bar-center')).toBeVisible();
    if (await page.getByTestId('tool-bar-side-right').count() === 0) await page.getByTestId('bar-toggle-right').click();
    await page.getByRole('tab', { name, exact: true }).click();
    await page.mouse.move(0, 0);
};
const openTool = async (page: Page, name: string) => {
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: `${name}…` }).click();
    await page.mouse.move(0, 0);
};
const configurePi = (page: Page) => page.getByTestId('toolbox-row-pi-cli')
    .getByRole('button', { name: 'Configure Pi (harness)', exact: true });
const openPiPanel = async (page: Page) => {
    await openTool(page, 'Extensions and Components');
    await configurePi(page).click();
};
const choose = async (page: Page, label: string, text: string) => {
    await page.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: label, exact: true }) }).click();
    await page.locator('.ant-select-dropdown:visible').getByText(text, { exact: true }).click();
};

test.afterEach(resetViewState);

test('closes the Pi panel when disabled in Extensions and Components and restores it when enabled', async ({ page, request }) => {
    const toolbox = `${workerApi()}/toolbox`;
    const registration = `${toolbox}/registration`;
    const { components } = await (await request.get(toolbox)).json();
    const pi = components.find((component: { id: string }) => component.id === 'pi-cli');
    expect(pi).toBeDefined();
    try {
        await page.goto('works');
        await openPiPanel(page);
        const panel = page.getByTestId('harness-profiles-panel');
        await expect(panel).toBeVisible();
        await openTool(page, 'Credential Store');
        const credentialStore = page.getByTestId('central-panel-credential-store');
        await page.getByRole('button', { name: 'Add credential' }).click();
        const keyType = credentialStore.getByRole('combobox', { name: 'Key type' });
        await keyType.click();
        await page.getByRole('option', { name: 'Pi API key', exact: true }).click();
        await credentialStore.getByRole('textbox', { name: 'Key name' }).fill('fixture');
        const keyEditor = credentialStore.getByRole('region', { name: 'Pi API key · fixture' });
        await expect(keyEditor).toBeVisible();
        await openTool(page, 'Extensions and Components');

        const switchPi = page.getByTestId('toolbox-row-pi-cli').getByRole('switch');
        await expect(switchPi).toBeChecked();
        await switchPi.click();
        await expect(switchPi).not.toBeChecked();
        await expect(panel).toHaveCount(0);
        await expect(configurePi(page)).toHaveCount(0);
        await page.getByTestId('central-panel-toolbox-close').click();
        await expect(credentialStore).toBeVisible();
        await expect(keyEditor).toHaveCount(0);
        await expect(keyType).toHaveValue('');

        await openTool(page, 'Extensions and Components');
        await switchPi.click();
        await expect(switchPi).toBeChecked();
        await configurePi(page).click();
        await expect(panel).toBeVisible();
    } finally {
        await request.post(registration, { data: { ids: ['pi-cli'], enabled: pi.registered } });
    }
});

test('configures reusable Pi connections and diagnoses model capabilities', async ({ page }, testInfo) => {
    await api('/profiles', 'PUT', { version: 1, profiles: [], installations: [] });
    await page.goto('works'); await openTool(page, 'Extensions and Components');
    await expect(page.getByTestId('toolbox-panel').getByTestId('harness-profiles-panel')).toHaveCount(0);
    await configurePi(page).click();
    const panel = page.getByTestId('harness-profiles-panel');
    await expect(page.getByTestId('tool-bar-side-center').getByTestId('harness-profiles-panel')).toBeVisible();
    await panel.getByRole('tab', { name: 'Advanced', exact: true }).click();
    await expect(panel.getByLabel('Installation version', { exact: true })).toHaveValue('1.7.0');
    await panel.getByLabel('Installation id', { exact: true }).fill('fixture');
    await panel.getByLabel('Installation executable', { exact: true }).fill(fakePi);
    await panel.getByRole('button', { name: 'Declare installation', exact: true }).click();
    await expect.poll(async () => (await api('/profiles')).installations[0]).toMatchObject({ id: 'fixture', engine: 'pi', version: '1.7.0', protocol: 'pi-rpc-1.7' });
    await panel.getByRole('tab', { name: 'Profiles', exact: true }).click();
    await page.setViewportSize({ width: 400, height: 900 });
    for (const [name, provider] of [['Pi multi-provider', 'openai'], ['Pi second account', 'openai']]) {
        await panel.getByRole('button', { name: 'New profile', exact: true }).click();
        await panel.getByLabel('Profile name', { exact: true }).fill(name);
        await expect(panel.getByRole('list', { name: 'Connections', exact: true })).toHaveCount(0);
        await expect(panel.getByRole('button', { name: 'Test API connection', exact: true })).toBeDisabled();
        if (name === 'Pi multi-provider') {
            await page.screenshot({ path: testInfo.outputPath('pi-profile-empty-narrow.png') });
        }
        await panel.getByRole('button', { name: 'Add connection', exact: true }).click();
        await panel.getByLabel('Provider 1', { exact: true }).fill(provider);
        await panel.getByLabel('Endpoint 1', { exact: true }).fill('http://127.0.0.1:1/v1');
        await panel.getByRole('button', { name: 'Add model', exact: true }).click();
        await panel.getByLabel('Model 1.1', { exact: true }).fill('shared-model');
        await expect(panel.getByRole('radio', { name: 'Use shared-model by default', exact: true })).toBeChecked();
        if (name === 'Pi multi-provider') {
            await panel.getByRole('button', { name: 'Add connection', exact: true }).click();
            await expect(panel.getByRole('button', { name: 'openai', exact: true })).toHaveAttribute('aria-expanded', 'false');
            await expect(panel.getByLabel('Endpoint 1', { exact: true })).toBeHidden();
            await panel.getByLabel('Provider 2', { exact: true }).fill('deepseek');
            await panel.getByLabel('Endpoint 2', { exact: true }).fill('http://127.0.0.2:1/v1');
            await panel.getByRole('button', { name: 'Add model', exact: true }).click();
            await panel.getByLabel('Model 2.1', { exact: true }).fill('deepseek-chat');
            const radio = panel.getByRole('radio', { name: 'Use deepseek-chat by default', exact: true });
            await radio.focus();
            await radio.press('Space');
            await expect(radio).toBeChecked();
            await expect.poll(async () => (await api('/profiles')).profiles.find((one: any) => one.name === name)?.defaultModel).toBe('deepseek/deepseek-chat');
            const deepseek = panel.getByRole('button', { name: 'deepseek', exact: true });
            await deepseek.click();
            await expect(deepseek).toHaveAttribute('aria-expanded', 'false');
            await expect(panel.getByLabel('Endpoint 2', { exact: true })).toBeHidden();
            await panel.evaluate(element => element.parentElement!.scrollTo(0, 0));
            await page.screenshot({ path: testInfo.outputPath('pi-profile-connections-narrow.png') });

            await panel.getByRole('button', { name: 'openai', exact: true }).press('Enter');
            const model = panel.getByRole('button', { name: 'shared-model', exact: true });
            await expect(model).toHaveAttribute('aria-expanded', 'false');
            await expect(panel.getByLabel('Model 1.1', { exact: true })).toBeHidden();
            await model.press('Enter');
            const capabilities = panel.getByRole('group', { name: 'Model capabilities and limits' });
            await expect(capabilities.getByRole('checkbox', { name: 'Supports reasoning' })).toBeVisible();
            await expect(capabilities.getByRole('checkbox', { name: 'Accepts images' })).toBeVisible();
            await expect(capabilities).not.toContainText(/Supports reasoning|Accepts images/);
            await capabilities.getByRole('checkbox', { name: 'Accepts images' }).focus();
            await expect(page.getByRole('tooltip').filter({ hasText: 'Accepts images' })).toBeVisible();
            const endpoint = panel.getByLabel('Endpoint 1', { exact: true });
            expect((await endpoint.boundingBox())?.height).toBe(23);
            const apiFormat = panel.getByRole('combobox', { name: 'API protocol 1' }).locator('xpath=ancestor::div[contains(@class,"ant-select-single")][1]');
            expect((await apiFormat.boundingBox())?.height).toBe(23);
            await expect(apiFormat.locator('.ant-select-suffix')).toBeVisible();
            const provider = panel.getByLabel('Provider 1', { exact: true });
            const fields = (await provider.boundingBox())!;
            expect((await apiFormat.boundingBox())!.y - fields.y - fields.height).toBe(7);
            await endpoint.hover();
            await expect(page.getByRole('tooltip').filter({ hasText: 'API base URL' })).toContainText('*');
            expect(await endpoint.evaluate(element => !!element.closest('[title]:not([title=""])'))).toBe(false);
            expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
            await page.screenshot({ path: testInfo.outputPath('pi-profile-model-narrow.png') });
            const firstDefault = panel.getByRole('radio', { name: 'Use shared-model by default', exact: true });
            await firstDefault.focus();
            await firstDefault.press('Space');
            await panel.getByRole('button', { name: 'Add model', exact: true }).click();
            await expect(model).toHaveAttribute('aria-expanded', 'false');
            await panel.getByLabel('Model 1.2', { exact: true }).fill('temporary-model');
            await panel.getByRole('button', { name: 'temporary-model', exact: true }).click({ button: 'right' });
            await expect(page.getByRole('menuitem', { name: 'Remove connection', exact: true })).toBeHidden();
            await page.getByRole('menuitem', { name: 'Remove model', exact: true }).click();
            await expect(panel.getByRole('button', { name: 'temporary-model', exact: true })).toHaveCount(0);
        }
        await expect.poll(async () => (await api('/profiles')).profiles.find((one: any) => one.name === name)?.defaultModel).toBe('openai/shared-model');
    }
    const state = await api('/profiles');
    expect(state.profiles).toHaveLength(2);
    expect(state.profiles[0].connections.map((one: any) => one.provider)).toEqual(['openai', 'deepseek']);
    await page.setViewportSize({ width: 720, height: 900 });
    await panel.getByRole('button', { name: 'Add API key', exact: true }).click();
    await panel.getByLabel('Private key reference', { exact: true }).fill('ui-key');
    await panel.getByLabel('Private API key', { exact: true }).fill('fixture-ui-key');
    await panel.getByRole('button', { name: 'Store key', exact: true }).click();
    await expect(panel.getByRole('region', { name: 'openai', exact: true }).getByText(/^ui-key ·/)).toBeVisible();
    await panel.getByRole('button', { name: 'Check models', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('1 configured model recognised by Pi');
    await expect(panel.getByRole('status')).toContainText('openai/shared-model');
    await panel.evaluate(element => element.parentElement!.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath('pi-profiles.png') });
    await choose(page, 'Default reasoning level', 'Off');
    await expect(panel.getByRole('combobox', { name: 'Default reasoning level', exact: true })).toBeEnabled();
    await panel.getByRole('button', { name: 'Test API connection', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('API connection succeeded for openai/shared-model');

    await panel.getByRole('tab', { name: /API keys/ }).click();
    const stored = panel.getByTestId('private-key-ui-key');
    await expect(stored).toContainText('Pi second account / openai');
    await expect(stored).not.toContainText('fixture-ui-key');
    await page.screenshot({ path: testInfo.outputPath('pi-api-keys.png') });
    await stored.getByRole('button', { name: 'Show key', exact: true }).click();
    await expect(stored).toContainText('fixture-ui-key');
    await stored.getByRole('button', { name: 'Hide key' }).click();
    await expect(stored).not.toContainText('fixture-ui-key');
    await stored.getByRole('button', { name: 'Remove key', exact: true }).click();
    await expect(stored).toHaveCount(0);
    await panel.getByRole('tab', { name: 'Profiles', exact: true }).click();
    await expect(panel.getByText('Key missing', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Check models', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('API key private:ui-key');
    await page.setViewportSize({ width: 720, height: 900 });
    await panel.evaluate(element => element.parentElement!.scrollTo(0, 0));
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('pi-profiles-narrow.png') });
});

test('explains empty models, invalid drafts and a request URL used as the base URL', async ({ page }) => {
    await seed();
    const doc = await api('/profiles');
    await api('/profiles', 'PUT', { version: 1, installations: doc.installations, profiles: [{ ...profile('empty', 'Empty profile', 'deepseek'), defaultModel: '', connections: [] }] });
    await page.goto('works');
    await openPiPanel(page);
    const panel = page.getByTestId('harness-profiles-panel');
    let checks = 0;
    page.on('request', request => { if (request.url().endsWith('/diagnostic')) checks++; });
    await panel.getByRole('button', { name: 'Check models', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('No models are configured. Add a model ID');
    await panel.getByRole('button', { name: 'Add connection', exact: true }).click();
    await panel.getByRole('button', { name: 'Check models', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('Your changes could not be saved');
    expect(checks).toBe(0);
    await panel.getByLabel('Provider 1', { exact: true }).fill('deepseek');
    await panel.getByLabel('Endpoint 1', { exact: true }).fill('https://api.deepseek.com/chat/completions');
    await expect(panel.getByText(/Pi adds \/chat\/completions itself/)).toBeVisible();
    await panel.getByRole('button', { name: 'Use base URL', exact: true }).click();
    await expect(panel.getByLabel('Endpoint 1', { exact: true })).toHaveValue('https://api.deepseek.com');
    await panel.getByRole('button', { name: 'Add model', exact: true }).click();
    await panel.getByLabel('Model 1.1', { exact: true }).fill('custom-model');
    await panel.getByRole('button', { name: 'Check models', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('1 configured model recognised');
    await panel.getByLabel('Model 1.1', { exact: true }).fill('renamed-model');
    await expect(panel.getByRole('radio', { name: 'Use renamed-model by default', exact: true })).toBeChecked();
    await expect.poll(async () => (await api('/profiles')).profiles[0].defaultModel).toBe('deepseek/renamed-model');
});

test('distinguishes a Pi crash from a failed API request and redacts diagnostic details', async ({ page }) => {
    await seed();
    const doc = await api('/profiles');
    const broken = profile('pi-a', 'Diagnostic profile', 'openai');
    broken.connections[0].models[0].id = 'diagnostic-crash';
    broken.defaultModel = 'openai/diagnostic-crash';
    await api('/profiles', 'PUT', { version: 1, installations: doc.installations, profiles: [broken] });
    await page.goto('works');
    await openPiPanel(page);
    const panel = page.getByTestId('harness-profiles-panel');
    await panel.getByRole('button', { name: 'Test API connection', exact: true }).click();
    const status = panel.getByRole('status');
    await expect(status).toContainText('Pi stopped unexpectedly');
    await expect(status).toContainText('API access could not be verified');
    await status.getByText('Technical details', { exact: true }).click();
    await expect(status.locator('pre')).toBeVisible();
    await expect(status.locator('pre')).toContainText('Pi exit status: 7');
    await expect(status.locator('pre')).toContainText('simulated Pi crash using <redacted>');
    await expect(panel).not.toContainText('fixture-key-A');
    await panel.getByRole('button', { name: 'openai', exact: true }).click();
    await panel.getByRole('button', { name: 'diagnostic-crash', exact: true }).click();
    await panel.getByLabel('Model 1.1', { exact: true }).fill('diagnostic-api-error');
    await panel.getByRole('button', { name: 'Test API connection', exact: true }).click();
    await expect(status).toContainText('The model API request failed');
    await expect(status.locator('pre')).toBeVisible();
    await expect(status.locator('pre')).toContainText('401 Invalid API key: <redacted>');
    await expect(panel).not.toContainText('fixture-key-A');
});

test('runs a published Pi agent through chat, reconnect and stop', async ({ page, request }) => {
    const prompts: any[]=[];
    page.on('websocket',socket => socket.on('framesent',frame => { const message=JSON.parse(String(frame.payload));if(message.type==='prompt')prompts.push(message); }));
    await seed();
    const agent = await publishTestAgent(request, {
        name: 'Published Pi conversation agent', harness: 'pi', instructions: 'Use the review checklist.',
    }, 'skill-review-checklist');
    let conversationId: string | undefined;
    try {
        await page.goto('works'); await tab(page, 'Conversations');
        await chooseConversationAgent(page, agent.name, 'Pi / Pi account A', 'High');
        await expect(page.getByRole('dialog')).toBeHidden();
        const conversations = await api('/conversations');
        const conversation = conversations.find((one: any) => one.agentVersion?.agentId === agent.id);
        conversationId = conversation?.id;
        expect(conversation).toMatchObject({
            profileId: 'pi-a', model: 'openai/shared-model', effort: 'high',
            agentVersion: { agentId: agent.id, commit: agent.published.commit, version: agent.published.version },
        });
        const details = page.getByTestId('conversation-details');
        const summary = details.locator('summary');
        await summary.click();
        await expect(details.getByText('pi-a', { exact: true })).toBeVisible();
        const sizes = await details.evaluate(element => {
            const style = getComputedStyle(element);
            return {
                control: style.getPropertyValue('--kiao-control-font-size').trim(),
                text: style.getPropertyValue('--kiao-font-size').trim(),
            };
        });
        await expect(details).toHaveCSS('font-size', sizes.control);
        await expect(details.getByRole('paragraph')).toHaveCSS('font-size', sizes.text);
        await summary.click();
        await flushViewState(page);
        await expect.poll(async () => {
            const response = await page.request.get(`${workerApi()}/config/dashboard-view-state.json`);
            return (await response.json()).global?.chat?.activeConversationId;
        }).toBe(conversation.id);
        const box = page.locator('.chat-textarea');
        await box.fill('wait for follow-up'); await box.press('Control+Enter');
        await expect.poll(() => prompts.length).toBe(1);
        await expect(details.getByText(/\/pi\/sessions\/[^/]+\.jsonl$/)).toBeAttached();
        await expect(page.locator('.chat-message--user .chat-message-bubble')).toContainText('wait for follow-up');
        expect(prompts[0].model).toBeUndefined();
        expect(prompts[0].effort).toBe('high');
        await expect(page.getByRole('combobox', { name: 'Message delivery', exact: true })).toBeVisible();
        await choose(page, 'Message delivery', 'After current work');
        await box.fill('after work'); await box.press('Control+Enter');
        await expect(page.getByTestId('chat-queue')).toContainText('pending');
        await flushViewState(page); await page.reload(); await tab(page, 'Conversations');
        await expect(page.getByTestId('chat-queue')).toContainText('delivered', { timeout: 15000 });
        await expect.poll(async () => (await api(`/conversations/${conversation.id}`)).running).toBe(false);
        await expect(page.getByRole('button', { name: /Stop$/ })).toBeHidden();
        await box.fill('wait for follow-up');
        await page.getByRole('button', { name: /Send$/ }).click();
        await expect.poll(async () => (await api(`/conversations/${conversation.id}`)).running).toBe(true);
        await page.getByRole('button', { name: /Stop$/ }).click();
        await expect.poll(async () => (await api(`/conversations/${conversation.id}`)).running).toBe(false);
        const transcript = await api(`/conversations/${conversation.id}`);
        expect(transcript.messages.at(-1).interrupted).toBe(true);
        expect(JSON.stringify(transcript)).not.toContain('fixture-key-A');
        expect(transcript.messages.at(-1).execution).toMatchObject({ profileId: 'pi-a', version: '1.7.0', provider: 'openai' });
        const firstPrompt = transcript.messages.find((one: { role: string }) => one.role === 'user');
        expect(firstPrompt.instructions).toContain('Use the review checklist.');
        expect(firstPrompt.instructions).toContain('skill-review-checklist/SKILL.md');
    } finally {
        if (conversationId) await api(`/conversations/${conversationId}`, 'DELETE');
        await removeTestAgent(request, agent.id);
    }
});

test('plays a Pi chain with compaction and a profile change using separate conversations', async ({ request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    await seed();
    const a = await api('/agents', 'POST', { name: `Pi A ${Date.now()}`, harnesses: ['pi'], instructions: 'Task instructions A' });
    const b = await api('/agents', 'POST', { name: `Pi B ${Date.now()}`, harnesses: ['pi'], instructions: 'Task instructions B' });
    await api(`/agents/${a.id}/publish`, 'POST', {});
    await api(`/agents/${b.id}/publish`, 'POST', {});
    const board = await api('/boards', 'POST', { name: `Pi chain ${Date.now()}` });
    const handle = board.board?.slug || board.slug;
    try {
        const first = crypto.randomUUID(), next = crypto.randomUUID();
        await api(`/boards/${handle}/flow-nodes`, 'POST', { flowNodes: [
            { id: first, title: 'First Pi task', type: 'ai', body: 'First task', status: 'ready', settings: { agent: a.id, harness: 'pi', profileId: 'pi-a', effort: 'off', permission: 'bypassPermissions', folder: '/' }, spot: { x: 100, y: 100 }, onSuccess: { flowNode: next, mode: 'continue', compact: true } },
            { id: next, title: 'Next profile task', type: 'ai', body: 'Next task', status: 'ready', settings: { agent: b.id, harness: 'pi', profileId: 'pi-b', effort: 'off', permission: 'bypassPermissions', folder: '/' }, spot: { x: 500, y: 100 } },
        ] });
        const started = await api('/chain-runs/play', 'POST', { path: handle, flowNodeId: first, name: 'Pi qualification' });
        await expect.poll(async () => (await api('/chain-runs')).runs.find((one: any) => one.id === started.run.id)?.state, { timeout: 25000 }).toBe('ended');
        const detail = await api(`/boards/${handle}`);
        expect(detail.flowNodes.map((one: any) => one.status)).toEqual(['done', 'done']);
        const one = await api(`/conversations/${detail.flowNodes.find((node:any) => node.id === first).chat}`);
        const two = await api(`/conversations/${detail.flowNodes.find((node:any) => node.id === next).chat}`);
        expect(one.profileId).toBe('pi-a'); expect(two.profileId).toBe('pi-b');
        expect(one.sessionId).not.toBe(two.sessionId);
        expect(two.messages.filter((one: any) => one.role === 'user').at(-1).composedPrompt).toContain('Previous conversation transcript');
        await api(`/agents/${a.id}`, 'PATCH', { instructions: 'Updated task instructions A' });
        await api(`/agents/${a.id}/publish`, 'POST', {});
        await api(`/boards/${handle}/flow-nodes/${first}`, 'PATCH', {status:'ready',onSuccess:{flowNode:'',mode:'end'}});
        const replay = await api('/chain-runs/play','POST',{path:handle,flowNodeId:first,name:'Changed profile replay'});
        await expect.poll(async () => (await api('/chain-runs')).runs.find((one:any) => one.id === replay.run.id)?.state,{timeout:20000}).toBe('ended');
        const replayed = await api(`/boards/${handle}`);
        const newChat = await api(`/conversations/${replayed.flowNodes.find((one:any) => one.id === first).chat}`);
        expect(newChat.profileId).toBe('pi-a');
        expect(newChat.id).toBe(one.id);
        expect(newChat.agentVersion.version).toBe('0.0.1');
        await api(`/boards/${handle}/flow-nodes/${first}`, 'PATCH', {
            status: 'ready',
            settings: { agent: a.id, harness: 'pi', profileId: 'pi-b', effort: 'off', permission: 'bypassPermissions', folder: '/' },
        });
        const fresh = await api('/chain-runs/play', 'POST', { path: handle, flowNodeId: first, name: 'New task profile' });
        await expect.poll(async () => (await api('/chain-runs')).runs.find((one:any) => one.id === fresh.run.id)?.state, {timeout:20000}).toBe('ended');
        const after = await api(`/boards/${handle}`);
        const freshChat = await api(`/conversations/${after.flowNodes.find((node:any) => node.id === first).chat}`);
        expect(freshChat.profileId).toBe('pi-b');
        expect(freshChat.agentVersion.version).toBe('0.0.2');
        expect(freshChat.id).not.toBe(one.id);
        const executions = await api(`/boards/${handle}/flow-nodes/${first}/executions`);
        expect(new Set(executions.map((execution: any) => `${execution.conversationId}:${execution.agent.version}`)))
            .toEqual(new Set([`${one.id}:0.0.1`, `${freshChat.id}:0.0.2`]));
        expect(executions).toEqual(expect.arrayContaining([
            expect.objectContaining({ conversationId: one.id, harness: 'pi', model: 'openai/shared-model', effort: 'off',
                agent: expect.objectContaining({ agentId: a.id, resolvedProfileId: 'pi-a' }) }),
            expect.objectContaining({ conversationId: freshChat.id, harness: 'pi', model: 'deepseek/shared-model', effort: 'off',
                agent: expect.objectContaining({ agentId: a.id, resolvedProfileId: 'pi-b' }) }),
        ]));

    } finally {
        await api(`/boards/${handle}`, 'DELETE');
        await removeTestAgent(request, a.id);
        await removeTestAgent(request, b.id);
    }
});
