import { test, expect, Page, type APIRequestContext, workerApi, flushViewState, resetViewState } from '../harness';
import { chooseConversationAgent, publishTestAgent, removeTestAgent } from '../conversationAgents';

/**
 * E2E: the server-side conversation registry.
 *
 * A conversation is a record in the service's own state directory — its folder, its settings and
 * its transcript — and not a buffer belonging to the tab that made it. That is the whole point of
 * moving it off the client: the switcher survives a reload, a second tab sees the same list, and a
 * conversation created anywhere appears everywhere. So every step here is asserted against
 * `GET /hybridflow-runner/conversations` rather than against the list the click just rendered — a switcher
 * that kept its own private state would look identical from the browser and lose everything on the
 * next load.
 *
 * No prompt is sent. Creating, renaming, switching and deleting never reach a model, so a model
 * call would spend Anthropic quota only to make the spec wait on an answer it does not assert.
 *
 */

const TIMEOUT = 15000;
const VIEW_STATE_DOC = 'dashboard-view-state.json';

/** Both conversations are created here, so both are told apart by title rather than by folder. */
const FOLDER = 'works';

/**
 * Two conversations created empty are both named "New conversation" — the placeholder that a title
 * derived from the first prompt replaces. Since no prompt is sent, the spec names them itself,
 * which is also what makes the two rows tellable apart in the switcher.
 */
const TITLE_A = 'E2E conversation alpha';
const TITLE_B = 'E2E conversation beta';

/** The pinning test's own pair. The registry outlives a test, so two titles are never shared. */
const TITLE_PINNED = 'E2E conversation pinned';
const TITLE_LISTED = 'E2E conversation listed';

const TAB_TITLE = 'Conversations';

const SELECTORS = {
    RIGHT_TOGGLE: '[data-testid="bar-toggle-right"]',
    RIGHT_COLUMN: '[data-testid="tool-bar-side-right"]',
};

/**
 * The switcher lists the unpinned conversations and exposes the selected conversation's actions.
 *
 * A **pinned** conversation leaves that select for a column of its own, headed by a row carrying
 * the same actions: so `.chat-column` counts the chats the panel is showing at once, and
 * `--header` counts the pinned ones. Both are what the layout *is*, which is why they are asserted
 * through the DOM here while the pin itself is asserted through the registry.
 */
const PANEL = {
    ROOT: '.chat-prompt',
    SWITCHER: '.chat-conversation-list',
    CONVERSATION_SELECT: '.chat-conversation-select',
    /** The switcher's own dropdown; the panel holds other selects, and they open the same markup. */
    CONVERSATION_OPTION: '.chat-conversation-popup .ant-select-item-option',
    COLUMN: '.chat-column',
    PINNED_HEADER: '.chat-conversation-row--header',
    COMPOSER: '.chat-textarea',
};

/** antd puts the same aria-label on the icon inside a button, so the button is named explicitly. */
const action = (name: string) => `button[aria-label="${name}"]`;

/** Opens the switcher's dropdown and takes the conversation named. */
const selectConversation = async (page: Page, title: string) => {
    await page.locator(PANEL.CONVERSATION_SELECT).click();
    const option = page.locator(PANEL.CONVERSATION_OPTION, { hasText: title });
    await expect(option).toBeVisible({ timeout: TIMEOUT });
    await option.click();
};

interface Conversation {
    id: string;
    title: string;
    folder: string;
    agentVersion: { agentId: string; commit: string };
    model: string;
    effort: string;
    permissionMode: string;
    running: boolean;
    archived: boolean;
    pinned: boolean;
    messageCount: number;
}

interface ViewStateFile {
    version: number;
    global: Record<string, Record<string, unknown>>;
    folders: Record<string, unknown>;
    files: Record<string, unknown>;
}

const listConversations = async (includeArchived = false): Promise<Conversation[]> => {
    const query = includeArchived ? '?archived=true' : '';
    const response = await fetch(`${workerApi()}/hybridflow-runner/conversations${query}`);
    if (!response.ok) throw new Error(`GET /hybridflow-runner/conversations answered ${response.status}`);
    return response.json() as Promise<Conversation[]>;
};

const conversationIds = async (): Promise<string[]> => (await listConversations()).map(c => c.id);

const patchConversation = async (id: string, body: Record<string, unknown>) => {
    const response = await fetch(`${workerApi()}/hybridflow-runner/conversations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`PATCH /hybridflow-runner/conversations/${id} answered ${response.status}`);
};

const readViewState = async (): Promise<ViewStateFile | null> => {
    const response = await fetch(`${workerApi()}/config/${VIEW_STATE_DOC}`);
    return response.ok ? response.json() as Promise<ViewStateFile> : null;
};

/** The starting selection for a fresh tab. */
const lastOpenedConversationId = async (): Promise<string | null> => {
    const state = await readViewState();
    const id = state?.global.chat?.activeConversationId;
    return typeof id === 'string' ? id : null;
};

/**
 * Clicks the panel's create control and reports the conversation it made. The id is taken from the
 * registry rather than from the DOM because the registry is what every later step asserts against,
 * and reading it from both would let the two drift without the spec noticing.
 */
const createConversation = async (page: Page, known: Set<string>, agentName: string): Promise<string> => {
    await chooseConversationAgent(page, agentName, 'Claude Code / haiku');
    let created = '';
    await expect.poll(async () => {
        created = (await conversationIds()).find(id => !known.has(id)) ?? '';
        return created;
    }, { timeout: TIMEOUT }).not.toBe('');
    known.add(created);
    return created;
};

const openChatPanel = async (page: Page) => {
    const column = page.locator(SELECTORS.RIGHT_COLUMN);
    const toggle = page.locator(SELECTORS.RIGHT_TOGGLE);
    await expect(toggle).toBeEnabled();
    if (await toggle.getAttribute('aria-pressed') === 'false') await toggle.click();
    await expect(column).toBeVisible();
    await column.getByRole('tab', { name: TAB_TITLE, exact: true }).click();
    await expect(page.locator(PANEL.ROOT)).toBeVisible();
};

test.describe('Chat conversations', () => {
    /** Everything this spec created, so the net below removes it whatever the test did. */
    const created = new Set<string>();
    const agents = new Set<string>();
    const seedConversation = async (request: APIRequestContext, agentId: string, title: string): Promise<Conversation> => {
        const response = await request.post(`${workerApi()}/hybridflow-runner/conversations`, {
            data: { title, folder: FOLDER, agentId, harness: 'claude', model: 'haiku' },
        });
        expect(response.ok(), await response.text()).toBe(true);
        const conversation = await response.json() as Conversation;
        created.add(conversation.id);
        return conversation;
    };
    test.beforeEach(resetViewState);
    test.afterEach(async ({ page }) => {
        await flushViewState(page);
        await resetViewState();
    });

    test.afterAll(async ({ request }) => {
        for (const id of created) {
            await fetch(`${workerApi()}/hybridflow-runner/conversations/${id}`, { method: 'DELETE' });
        }
        for (const id of agents) await removeTestAgent(request, id);
    });

    test('creates a Codex conversation with an explicit profile and enforces revocation after reload', async ({ page, request }) => {
        test.skip(!process.env.KIAO_TEST_CODEX_IMAGE || process.env.KIAO_TEST_CONTAINER_EXEC !== '1', 'requires the temporary Codex profile');
        const key = `${workerApi()}/credentials/CODEX_RESPONSES_KEY`;
        const agent = await publishTestAgent(request, { name: 'Profile reviewer', harness: 'codex' });
        agents.add(agent.id);
        expect((await request.put(key, { data: { secret: 'disposable-test-identity' } })).ok()).toBe(true);
        try {
            await page.goto(FOLDER);
            await openChatPanel(page);
            await page.getByRole('button', { name: 'New conversation', exact: true }).click();
            const dialog = page.getByRole('dialog', { name: 'New conversation' });
            const profiles = dialog.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Execution profile' }) });
            await expect(profiles).toHaveText('Worker host');
            await profiles.getByRole('combobox').click();
            await page.getByRole('option', { name: 'codex-review', exact: true }).click();
            const createdResponse = page.waitForResponse(res => res.url().endsWith('/container-profiles/codex-review/conversations'));
            await dialog.getByRole('row', { name: /^Profile reviewer / })
                .getByRole('button').first().click();
            const response = await createdResponse;
            expect(response.status(), await response.text()).toBe(201);
            const saved = await response.json();
            created.add(saved.id);
            expect(saved.containerProfile).toBe('codex-review');
            await patchConversation(saved.id, { title: 'Profile resume check' });
            await flushViewState(page);
            await page.reload();
            await expect(page.locator(SELECTORS.RIGHT_COLUMN)).toBeVisible();
            await openChatPanel(page);
            await selectConversation(page, 'Profile resume check');
            const detail = await request.get(`${workerApi()}/hybridflow-runner/conversations/${saved.id}`);
            expect((await detail.json()).containerProfile).toBe('codex-review');
            expect((await request.delete(key)).ok()).toBe(true);
            const composer = page.locator(PANEL.COMPOSER);
            await composer.fill('Check the selected execution profile');
            await composer.press('Control+Enter');
            await expect(page.getByText('configure the container Codex API key in Credential Store', { exact: false }).first()).toBeVisible();
        } finally {
            await fetch(key, { method: 'DELETE' });
        }
    });

    test('saves the Codex profile on an AI card and keeps secondary chats in that profile', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL || !process.env.KIAO_TEST_CODEX_IMAGE || process.env.KIAO_TEST_CONTAINER_EXEC !== '1',
            'requires a disposable V068 store and Codex profile');
        const agent = await publishTestAgent(request, { name: 'Card coder', harness: 'codex' });
        agents.add(agent.id);
        const runner = `${workerApi()}/hybridflow-runner`;
        const boardResponse = await request.post(`${runner}/boards`, { data: { name: `Profile card ${crypto.randomUUID().slice(0,8)}` } });
        expect(boardResponse.ok()).toBe(true);
        const { board } = await boardResponse.json();
        const path = `${runner}/boards/${board.id}`;
        try {
            const nodes = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [{
                title: 'Review sources', type: 'ai', body: 'Review the sources.',
                settings: { agent: agent.id, harness: 'codex', effort: 'low', permission: 'bypassPermissions', folder: '/' },
            }] } });
            expect(nodes.ok(), await nodes.text()).toBe(true);
            const { flowNodes: [node] } = await nodes.json();
            await page.goto(`hybridflow/boards/${board.slug}`);
            const card = page.getByTestId('flow-node-card').filter({ hasText: 'Review sources' });
            await card.dblclick();
            const options = page.getByRole('tab', { name: 'Options' });
            await options.click();
            const profile = page.getByRole('combobox', { name: 'Execution profile' });
            await expect(page.locator('.ant-select').filter({ has: profile })).toHaveText('Worker host');
            await profile.click();
            await page.getByRole('option', { name: 'codex-review', exact: true }).click();
            await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0].containerProfile).toBe('codex-review');
            const taskConversations = page.getByRole('region', { name: 'Task conversations' });
            await taskConversations.getByRole('button', { name: 'Conversation', exact: true }).click();
            const newConversation = page.getByRole('dialog', { name: 'Conversation', exact: true });
            const fixed = newConversation.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Execution profile' }) });
            await expect(fixed).toHaveText('codex-review');
            await expect(fixed.getByRole('combobox')).toBeDisabled();
            const host = await request.post(`${runner}/conversations`, { data: {
                agentId: agent.id, harness: 'codex', task: { board: board.id, flowNodeId: node.id },
            } });
            expect(host.status()).toBe(400);
            expect(await host.text()).toContain("choose this task's container execution profile");
        } finally {
            await request.delete(path);
        }
    });

    test('dropping a board into a conversation inserts a portable link at the caret', async ({ page }) => {
        const board = { id: crypto.randomUUID(), slug: 'release', name: 'Release' };
        await page.route('**/api/hybridflow/boards', route => route.fulfill({ json: { boards: [board] } }));
        await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({ json: { folders: [] } }));
        await page.goto(FOLDER);
        await openChatPanel(page);
        await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
        const prompt = page.locator(PANEL.COMPOSER);
        await prompt.fill('Check  first');
        await prompt.evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(6, 6));
        await page.getByTestId('board-row-release').getByRole('link').dragTo(prompt);
        await expect(prompt).toHaveValue('Check [Release](/hybridflow/boards/release) first');
    });

    test('keeps the conversation draft when opening a different file type from the File tree', async ({ page }) => {
        let registryReads = 0;
        page.on('request', request => {
            if (request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/hybridflow-runner/conversations')) {
                registryReads += 1;
            }
        });

        await page.goto('smoke/roundtrip.md');
        await expect(page).toHaveTitle('roundtrip');
        await openChatPanel(page);
        await expect.poll(() => registryReads).toBeGreaterThan(0);

        const composer = page.locator(PANEL.COMPOSER);
        await composer.fill('A draft to keep while browsing files');
        const readsBeforeNavigation = registryReads;

        await page.getByTestId('nav-item-smoke/sample.txt').click();

        await expect(page).toHaveTitle('sample');
        await expect(composer).toBeVisible();
        await expect(composer).toHaveValue('A draft to keep while browsing files');
        expect(registryReads).toBe(readsBeforeNavigation);
    });

    test('restores unsent drafts after switching panels and conversations', async ({ page, request }) => {
        const agent = await publishTestAgent(request, {
            name: 'Draft reviewer', harness: 'claude',
        });
        agents.add(agent.id);
        const first = await seedConversation(request, agent.id, 'First draft conversation');
        const second = await seedConversation(request, agent.id, 'Second draft conversation');

        await page.goto(FOLDER);
        await openChatPanel(page);
        const composer = page.locator(PANEL.COMPOSER);
        const switchAway = async () => {
            await page.locator(SELECTORS.RIGHT_COLUMN).getByRole('tab', { name: 'Board settings', exact: true }).click();
            await expect(composer).toBeHidden();
            await page.locator(SELECTORS.RIGHT_TOGGLE).click();
            await expect(composer).toHaveCount(0);
        };

        await expect(composer).toHaveAttribute('placeholder', /^Write a message/);
        await composer.fill('Draft for a new conversation');
        await switchAway();
        await openChatPanel(page);
        await expect(composer).toHaveValue('Draft for a new conversation');

        await selectConversation(page, first.title);
        await expect(composer).toHaveValue('');
        await composer.fill('First conversation draft');
        await selectConversation(page, second.title);
        await expect(composer).toHaveValue('');
        await composer.fill('Second conversation draft');

        await switchAway();
        await openChatPanel(page);
        await expect(composer).toHaveValue('Second conversation draft');
        await selectConversation(page, first.title);
        await expect(composer).toHaveValue('First conversation draft');
    });

    test('disabled harnesses expose no panels, credentials, usage or conversation features', async ({ page }) => {
        const agentName = `First conversation agent ${crypto.randomUUID()}`;
        await page.setViewportSize({ width: 1120, height: 800 });
        await page.route('**/api/agentic/agents', async route => {
            if (route.request().method() !== 'GET') return route.continue();
            const response = await route.fetch();
            const { agents } = await response.json() as { agents: { name: string }[] };
            await route.fulfill({ response, json: { agents: agents.filter(agent => agent.name === agentName) } });
        });
        const toolboxResponse = await fetch(`${workerApi()}/toolbox`);
        expect(toolboxResponse.ok).toBe(true);
        const toolbox = await toolboxResponse.json() as {
            components: { id: string; harness?: string; registered: boolean }[];
        };
        const clis = toolbox.components.filter(component => component.harness);
        expect(clis.map(cli => cli.harness).sort()).toEqual(['claude', 'codex', 'pi', 'vibe']);
        const register = async (ids: string[], enabled: boolean) => {
            const response = await fetch(`${workerApi()}/toolbox/registration`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids, enabled }),
            });
            expect(response.ok).toBe(true);
        };
        try {
            await register(clis.map(cli => cli.id), false);
            const optionsResponse = await fetch(`${workerApi()}/hybridflow-runner/options`);
            expect(await optionsResponse.json()).toMatchObject({ harnesses: [], enabledHarnesses: [] });
            const panels = await fetch(`${workerApi()}/hybridflow-runner/harness-models`);
            expect(await panels.json()).toEqual([]);
            for (const path of ['profiles', 'profile-secrets']) {
                expect((await fetch(`${workerApi()}/hybridflow-runner/${path}`)).status).toBe(404);
            }
            const creds = await (await fetch(`${workerApi()}/credentials`)).json();
            expect(creds.templates.map((entry: { id: string }) => entry.id)).not.toContain('PI_KEY.');
            expect(Object.keys(creds.procedures).filter(id => id.startsWith('login-'))).toEqual([]);
            for (const cli of clis) {
                const response = await fetch(`${workerApi()}/hybridflow-runner/usage?harness=${cli.harness}`);
                expect(response.status).toBe(404);
            }
            const authResponse = await fetch(`${workerApi()}/hybridflow-runner/auth/status`);
            expect(authResponse.status).toBe(404);

            const probes: string[] = [];
            page.on('request', request => {
                if (/\/hybridflow-runner\/(auth|usage)/.test(request.url())) probes.push(request.url());
            });
            await page.goto(FOLDER);
            await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
            const tools = page.getByRole('button', { name: 'Tools', exact: true });
            await tools.click();
            await expect(page.getByRole('menuitem', { name: 'Extensions and Components…' })).toBeVisible();
            await expect(page.getByRole('menuitem', { name: /\(harness\)/i })).toHaveCount(0);
            await tools.press('Escape');
            await openChatPanel(page);
            const setup = page.locator('.chat-setup-notice');
            const configurationLink = setup.getByRole('link', { name: 'Extensions and Components', exact: true });
            const agentLink = setup.getByRole('link', { name: 'agent', exact: true });
            await expect(configurationLink).toBeVisible();
            await expect(agentLink).toBeVisible();
            await expect(page.locator('.chat-login-banner')).toHaveCount(0);
            await page.getByRole('button', { name: 'New conversation', exact: true }).click();
            const dialogue = page.getByRole('dialog', { name: 'New conversation' });
            // No confirmation and no cancel: the catalogue cell is the only gesture the panel takes.
            await expect(dialogue.getByRole('button', { name: 'Create conversation', exact: true })).toHaveCount(0);
            await expect(dialogue.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
            await dialogue.getByRole('button', { name: 'Close', exact: true }).click();
            await expect(dialogue).toBeHidden();
            await expect(page.locator(PANEL.ROOT).getByRole('button', { name: /Send$/ })).toBeDisabled();

            const leftColumn = page.getByTestId('tool-bar-side-left');
            if (await leftColumn.count() === 0) await page.getByTestId('bar-toggle-left').click();
            await leftColumn.getByRole('tab', { name: 'Usage', exact: true }).click();
            await page.mouse.move(0, 0);
            await expect(page.locator('.chat-usage-tab').getByRole('status'))
                .toHaveText(/No harness is enabled and available/);
            await expect(page.locator('.chat-usage-tab').getByRole('region')).toHaveCount(0);
            expect(probes).toEqual([]);
            await page.getByRole('tab', { name: TAB_TITLE, exact: true }).click();

            await configurationLink.press('Enter');
            const configuration = page.getByRole('dialog', { name: 'Extensions and Components', exact: true });
            const claude = clis.find(cli => cli.harness === 'claude')!;
            await configuration.getByTestId(`toolbox-row-${claude.id}`).getByRole('switch').click();
            await expect(configurationLink).toHaveCount(0);
            await expect(agentLink).toBeVisible();
            await configuration.getByRole('button', { name: 'Close', exact: true }).click();

            await agentLink.click();
            const resources = page.getByRole('dialog', { name: 'Agentic resources', exact: true });
            await resources.getByRole('button', { name: 'New agent', exact: true }).click();
            const newAgent = page.getByRole('dialog', { name: 'New agent', exact: true });
            await newAgent.getByRole('textbox', { name: 'Name', exact: true }).fill(agentName);
            const creation = page.waitForResponse(response => response.url().endsWith('/api/agentic/agents') &&
                response.request().method() === 'POST');
            await newAgent.getByRole('button', { name: 'Create', exact: true }).click();
            const response = await creation;
            expect(response.ok(), await response.text()).toBe(true);
            agents.add((await response.json()).id);
            await expect(setup).toHaveCount(0);
        } finally {
            for (const enabled of [true, false]) {
                const ids = clis.filter(cli => cli.registered === enabled).map(cli => cli.id);
                if (ids.length) await register(ids, enabled);
            }
        }
    });

    test('creates two conversations, switches between them, and deletes one', async ({ page, request }) => {
        const known = new Set(await conversationIds());
        const instructions = 'Review changes before proposing edits.\n'.repeat(40).trim();
        const agent = await publishTestAgent(request, {
            name: 'Conversation reviewer', harness: 'claude', instructions,
        });
        agents.add(agent.id);

        await page.goto(FOLDER);
        await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
        await openChatPanel(page);

        // 1. Two conversations with the same fixed folder path relative to the DCMS root.
        const idA = await createConversation(page, known, agent.name);
        created.add(idA);
        const idB = await createConversation(page, known, agent.name);
        created.add(idB);
        expect(idA).not.toBe(idB);

        const registry = await listConversations();
        for (const id of [idA, idB]) {
            expect(registry.find(c => c.id === id))
                .toMatchObject({
                    folder: FOLDER, running: false, archived: false, messageCount: 0, model: 'haiku', effort: 'low',
                    permissionMode: 'bypassPermissions',
                    agentVersion: { agentId: agent.id, commit: agent.published.commit },
                });
        }

        const history = page.locator('.chat-messages-area');
        const details = history.getByTestId('conversation-details');
        const summary = details.locator('summary');
        await expect(summary).toContainText(agent.name);
        await expect(details).not.toHaveAttribute('open');
        await summary.press('Enter');
        await expect(details).toHaveAttribute('open', '');
        await expect(details.getByText(idB, { exact: true })).toBeVisible();
        await expect(details.getByText(instructions, { exact: true })).toBeVisible();
        await expect(details.locator('dt:text-is("Conversation folder (DCMS link)") + dd')).toHaveText(`/${FOLDER}`);
        await expect(details.locator('dt:text-is("Working directory") + dd')).toHaveText(new RegExp(`^/.+/${FOLDER}$`));
        await expect(details.getByText(new RegExp(`/conversations/${idB}/transcript\\.jsonl$`))).toBeVisible();
        await expect(summary).toBeInViewport();
        await history.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await expect(summary).not.toBeInViewport();
        await summary.press('Enter');
        await expect(details).not.toHaveAttribute('open');

        // 2. Name them from outside the browser. That is not a shortcut around a rename control: it
        // is the assertion that a conversation changed anywhere reaches every open socket, which is
        // what keeps a switcher left open in one tab honest about work done in another.
        await patchConversation(idA, { title: TITLE_A });
        await patchConversation(idB, { title: TITLE_B });

        const panel = page.locator(PANEL.ROOT);

        // 3. Choose the conversation a fresh tab should open.
        const switcher = page.locator(PANEL.CONVERSATION_SELECT);
        const controlFontSize = await switcher.evaluate(element =>
            getComputedStyle(element).getPropertyValue('--kiao-control-font-size').trim());
        await switcher.click();
        const optionTitle = page.locator(PANEL.CONVERSATION_OPTION).getByText(TITLE_A, { exact: true });
        await expect(optionTitle).toHaveCSS('font-size', controlFontSize);
        await optionTitle.click();
        await expect(switcher.getByText(TITLE_A, { exact: true })).toHaveCSS('font-size', controlFontSize);
        await expect.poll(lastOpenedConversationId, { timeout: TIMEOUT }).toBe(idA);
        await selectConversation(page, TITLE_B);
        await expect.poll(lastOpenedConversationId, { timeout: TIMEOUT }).toBe(idB);

        const browserState = await page.evaluate(() => {
            const chatValues = (storage: Storage) => Object.keys(storage)
                .filter(key => /claude|chat|agent|harness|conversation/i.test(key))
                .map(key => storage.getItem(key));
            return { local: chatValues(localStorage), session: chatValues(sessionStorage) };
        });
        expect(browserState).toEqual({ local: [], session: [idB] });

        const remove = panel.getByRole('button', { name: 'Remove conversation' });
        await remove.focus();
        await expect(page.getByRole('tooltip').getByText('Remove conversation', { exact: true })).toBeVisible();
        await remove.press('Enter');
        const removal = page.getByRole('dialog', { name: `Remove “${TITLE_B}”?` });
        await expect(removal.getByRole('button', { name: 'Cancel' })).toBeFocused();
        await expect(removal.getByRole('button', { name: 'Archive' })).toBeEnabled();
        await removal.getByRole('button', { name: 'Delete' }).click();

        await expect.poll(async () => {
            await page.locator(PANEL.CONVERSATION_SELECT).click();
            const gone = await page.locator(PANEL.CONVERSATION_OPTION, { hasText: TITLE_B }).count();
            await page.keyboard.press('Escape');
            return gone;
        }, { timeout: TIMEOUT }).toBe(0);
        await expect.poll(conversationIds, { timeout: TIMEOUT }).not.toContain(idB);
        expect(await conversationIds()).toContain(idA);
        created.delete(idB);
    });

    test('keeps each browser tab on its conversation across background updates and reloads', async ({ page, context, request }) => {
        const agent = await publishTestAgent(request, { name: 'Two-tab reviewer', harness: 'claude' });
        agents.add(agent.id);
        const first = await seedConversation(request, agent.id, 'First tab conversation');
        const second = await seedConversation(request, agent.id, 'Second tab conversation');

        await page.goto(FOLDER);
        await openChatPanel(page);
        await selectConversation(page, first.title);
        await expect.poll(lastOpenedConversationId).toBe(first.id);
        const composer = page.locator('.chat-column--main').locator(PANEL.COMPOSER);
        await composer.fill('Draft for the first conversation');

        const other = await context.newPage();
        await other.goto(FOLDER);
        await openChatPanel(other);
        await expect(other.locator(PANEL.CONVERSATION_SELECT)).toContainText(first.title);
        await selectConversation(other, second.title);
        await expect.poll(lastOpenedConversationId).toBe(second.id);

        // Saving an unrelated layout change rereads the other tab's view state.
        const saved = page.waitForResponse(response => response.request().method() === 'PUT'
            && response.url().endsWith(VIEW_STATE_DOC));
        await page.getByTestId('bar-toggle-left').click();
        await saved;
        const renamed = 'Updated in the second tab';
        await patchConversation(second.id, { title: renamed });
        await expect(other.locator(PANEL.CONVERSATION_SELECT)).toContainText(renamed);
        await expect(page.locator(PANEL.CONVERSATION_SELECT)).toContainText(first.title);
        await expect(composer).toHaveValue('Draft for the first conversation');

        await page.reload();
        await openChatPanel(page);
        await expect(page.locator(PANEL.CONVERSATION_SELECT)).toContainText(first.title);
        await patchConversation(first.id, { archived: true });
        await expect(page.locator(PANEL.CONVERSATION_SELECT)).toContainText('Select a conversation');
        await expect(other.locator(PANEL.CONVERSATION_SELECT)).toContainText(renamed);
        expect(await lastOpenedConversationId()).toBe(second.id);
        await other.close();
    });

    test('pins a conversation into a column of its own, and unpins it back into the list', async ({ page, request }) => {
        const known = new Set(await conversationIds());
        const agent = await publishTestAgent(request, { name: 'Pinned conversation reviewer', harness: 'claude' });
        agents.add(agent.id);

        await page.goto(FOLDER);
        await expect(page.getByTestId('tool-bar-center')).toBeVisible({ timeout: TIMEOUT });
        await openChatPanel(page);

        const idPinned = await createConversation(page, known, agent.name);
        created.add(idPinned);
        const idListed = await createConversation(page, known, agent.name);
        created.add(idListed);
        await patchConversation(idPinned, { title: TITLE_PINNED });
        await patchConversation(idListed, { title: TITLE_LISTED });

        // The column is left at whatever width it was found at. Two panes need more room than
        // its default and scroll sideways without it — which is what the resize handle is for, and
        // why it no longer stops at 800px — but the width lives in the shared view state and every
        // spec that follows inherits it, so it is not this one's to change.
        {
            // Counted against what is already there rather than against 1: the registry is shared
            // with every other spec, and a conversation one of them pinned is a column too.
            const panel = page.locator(PANEL.ROOT);
            const columns = panel.locator(PANEL.COLUMN);
            const before = await columns.count();

            await selectConversation(page, TITLE_PINNED);
            await panel.getByRole('button', { name: 'Response token limit: None' }).press('Enter');
            const limits = page.getByRole('grid', { name: 'Response token limit' });
            await expect(limits.getByRole('row')).toHaveCount(4);
            await expect(limits.getByRole('gridcell')).toHaveCount(16);
            await expect(limits.getByRole('button', { name: 'None' })).toBeFocused();
            await limits.getByRole('button', { name: '40', exact: true }).click();
            await expect(panel.getByRole('button', { name: 'Response token limit: 40 tokens' })).toBeFocused();
            await panel.locator(PANEL.SWITCHER).locator(action('Pin')).click();

            // The record is what carries it, so every tab and the next session agree.
            await expect.poll(async () => (await listConversations()).find(c => c.id === idPinned)?.pinned,
                { timeout: TIMEOUT }).toBe(true);
            // The pinned one is not listed *and* shown: it left the list for its own column.
            await expect(columns).toHaveCount(before + 1);
            await expect(panel.locator('.chat-column--pinned').getByRole('button', {
                name: 'Response token limit: 40 tokens',
            })).toBeVisible();
            await expect(panel.locator(PANEL.PINNED_HEADER, { hasText: TITLE_PINNED })).toHaveCount(1);
            await page.locator(PANEL.CONVERSATION_SELECT).click();
            await expect(page.locator(PANEL.CONVERSATION_OPTION, { hasText: TITLE_PINNED })).toHaveCount(0);
            await page.keyboard.press('Escape');
            // Each column is a chat in its own right — box and all — which is what makes it worth a
            // column rather than a second list.
            await expect(panel.locator(PANEL.COMPOSER)).toHaveCount(before + 1);

            // Nothing about the arrangement is the browser's: a reload finds it as it was left.
            await flushViewState(page);
            await page.reload();
            await expect(page.locator(PANEL.ROOT)).toBeVisible({ timeout: TIMEOUT });
            await expect(page.locator(PANEL.COLUMN)).toHaveCount(before + 1, { timeout: TIMEOUT });

            // Unpinning gives the column back and puts the conversation where a reader left off:
            // in the list, and selected.
            await page.locator(PANEL.PINNED_HEADER, { hasText: TITLE_PINNED }).locator(action('Unpin')).click();
            await expect.poll(async () => (await listConversations()).find(c => c.id === idPinned)?.pinned,
                { timeout: TIMEOUT }).toBe(false);
            await expect(page.locator(PANEL.COLUMN)).toHaveCount(before);
            await expect.poll(lastOpenedConversationId, { timeout: TIMEOUT }).toBe(idPinned);
        }
    });

    test('filters the switcher, pinned panes and manager by the visible board', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const agent = await publishTestAgent(request, { name: 'Board filter reviewer', harness: 'claude' });
        agents.add(agent.id);
        const [free, first, second, archivedOnActiveTask, archivedOnArchivedTask] = await Promise.all([
            'Free chat', 'First board chat', 'Second board chat',
            'Archived chat on active task', 'Archived chat on archived task',
        ].map(title => seedConversation(request, agent.id, title)));
        await patchConversation(second.id, { pinned: true });
        await patchConversation(archivedOnActiveTask.id, { archived: true });
        await patchConversation(archivedOnArchivedTask.id, { archived: true });

        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const slugs: string[] = [];
        const boardWithTasks = async (...tasks: { chat: Conversation; archived?: boolean }[]) => {
            const response = await request.post(boards, { data: { name: `Board filter ${crypto.randomUUID()}` } });
            expect(response.ok(), await response.text()).toBe(true);
            const { board } = await response.json();
            slugs.push(board.slug);
            const added = await request.post(`${boards}/${board.slug}/flow-nodes`, {
                data: { flowNodes: tasks.map(({ chat, archived = false }) => ({
                    title: chat.title, type: 'ai', chat: chat.id, archived,
                })) },
            });
            expect(added.ok(), await added.text()).toBe(true);
            return board.slug as string;
        };

        const toolbar = page.getByRole('toolbar', { name: 'Conversations' });
        const manager = page.getByRole('dialog', { name: 'Manage conversations' });
        const manage = toolbar.getByRole('button', { name: 'Manage conversations' });
        const filter = { name: 'Filter conversations by board' };
        const row = (chat: Conversation) => manager.getByRole('checkbox', { name: new RegExp(chat.title) });
        const close = manager.getByRole('button', { name: 'Close' });
        const pinned = page.locator(PANEL.PINNED_HEADER, { hasText: second.title });
        try {
            const a = await boardWithTasks(
                { chat: first },
                { chat: archivedOnActiveTask },
                { chat: archivedOnArchivedTask, archived: true },
            );
            const b = await boardWithTasks({ chat: second });
            const detail = await (await request.get(`${boards}/${b}`)).json();
            const demoted = await request.patch(`${boards}/${b}/flow-nodes/${detail.flowNodes[0].id}`, {
                data: { conversation: { id: second.id, action: 'demote' } },
            });
            expect(demoted.ok(), await demoted.text()).toBe(true);
            await page.goto(FOLDER);
            await openChatPanel(page);
            await expect(toolbar.getByRole('switch', filter)).toBeChecked();
            await selectConversation(page, free.title);
            await expect(pinned).toHaveCount(0);
            await manage.click();
            await expect(row(free)).toBeVisible();
            await expect(row(first)).toHaveCount(0);
            await expect(row(second)).toHaveCount(0);
            await expect(row(archivedOnActiveTask)).toHaveCount(0);
            await expect(row(archivedOnArchivedTask)).toHaveAccessibleName(/Archived$/);
            await manager.getByRole('switch', filter).click();
            await expect(row(first)).toBeVisible();
            await expect(row(archivedOnActiveTask)).toBeVisible();
            await expect(row(archivedOnArchivedTask)).toBeVisible();
            await close.click();
            await expect(toolbar.getByRole('switch', filter)).not.toBeChecked();
            await expect(pinned).toBeVisible();
            await flushViewState(page);
            await page.goto(`hybridflow/boards/${a}`);
            await expect(toolbar).toBeVisible();
            await expect(toolbar.getByRole('switch', filter)).not.toBeChecked();
            await toolbar.getByRole('switch', filter).click();
            await expect(pinned).toHaveCount(0);
            await expect(page.getByTestId('conversation-details')).toHaveCount(0);
            await selectConversation(page, first.title);
            await manage.click();
            await expect(row(first)).toBeVisible();
            await expect(row(archivedOnActiveTask)).toHaveAccessibleName(/Archived$/);
            await expect(row(archivedOnArchivedTask)).toHaveCount(0);
            await expect(row(free)).toHaveCount(0);
            await expect(row(second)).toHaveCount(0);
            await manager.getByRole('switch', filter).click();
            await row(second).check();
            await manager.getByRole('switch', filter).click();
            await expect(manager.getByRole('button', { name: 'Remove selected conversations' })).toBeDisabled();
            await close.click();

            // The board stays loaded when its tab is covered by the document.
            await page.getByRole('tab', { name: 'Document', exact: true }).click();
            await manage.click();
            await expect(row(free)).toBeVisible();
            await expect(row(archivedOnArchivedTask)).toBeVisible();
            await expect(row(archivedOnActiveTask)).toHaveCount(0);
            await expect(row(first)).toHaveCount(0);
            await expect(row(second)).toHaveCount(0);
            await close.click();
            await flushViewState(page);
            await page.goto(`hybridflow/boards/${b}`);
            await expect(toolbar).toBeVisible();
            await expect(pinned).toBeVisible();
            await manage.click();
            await expect(row(second)).toBeVisible();
            await expect(row(first)).toHaveCount(0);
            await expect(row(free)).toHaveCount(0);
            await close.click();

            const newId = await createConversation(page, new Set(await conversationIds()), agent.name);
            created.add(newId);
            await expect(toolbar.getByRole('switch', filter)).toBeChecked();
            await expect(page.locator('.chat-column--main').getByTestId('conversation-details')).toContainText(newId);
            const updated = await (await request.get(`${boards}/${b}`)).json();
            expect(updated.flowNodes).toHaveLength(1);
            expect(updated.board.secondaryChats).toEqual([newId]);
            await expect(page.locator('.chat-column--main').getByRole('button', { name: 'Open task' })).toHaveCount(0);
            await patchConversation(newId, { title: 'Direct board conversation' });

            await toolbar.getByRole('switch', filter).click();
            const freeId = await createConversation(page, new Set(await conversationIds()), agent.name);
            created.add(freeId);
            await expect(toolbar.getByRole('switch', filter)).not.toBeChecked();
            await expect(page.locator('.chat-column--main').getByTestId('conversation-details')).toContainText(freeId);
            const afterFree = await (await request.get(`${boards}/${b}`)).json();
            expect(afterFree.flowNodes).toHaveLength(1);
            expect(afterFree.board.secondaryChats).toEqual([newId]);
            await toolbar.getByRole('switch', filter).click();
            await expect(page.getByTestId('conversation-details').filter({ hasText: freeId })).toHaveCount(0);

            await selectConversation(page, 'Direct board conversation');
            // An open free-conversation list follows task edits made by another client.
            await page.getByRole('tab', { name: 'Document', exact: true }).click();
            await manage.click();
            await expect(row(free)).toBeVisible();
            await expect(manager.getByText('Direct board conversation')).toHaveCount(0);
            const linked = await request.post(`${boards}/${b}/flow-nodes`, {
                data: { flowNodes: [{ title: 'Attach the free chat', type: 'ai', chat: free.id }] },
            });
            expect(linked.ok(), await linked.text()).toBe(true);
            await expect(row(free)).toHaveCount(0);
        } finally {
            for (const slug of slugs) await request.delete(`${boards}/${slug}`);
        }
    });

    test('uses board defaults for new AI tasks and manages direct board conversations', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const agent = await publishTestAgent(request, { name: 'Board reviewer', harness: 'claude' });
        agents.add(agent.id);
        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const { board } = await (await request.post(boards, { data: { name: `Board chats ${crypto.randomUUID()}` } })).json();
        const url = `${boards}/${board.id}`;
        const read = async () => (await request.get(url)).json();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const start = button('New board conversation');
        const open = button('Open board conversation');
        const menu = button('Board conversations');
        const settings = async () => {
            await button('Board settings').click();
            // The task editor also has an Options tab while the right panel is switching.
            await expect(button('Board status')).toBeVisible();
            await page.getByRole('tab', { name: 'Options', exact: true }).click();
            await expect(page.getByRole('region', { name: 'Board conversations' })).toBeVisible();
        };
        const table = page.getByRole('table', { name: 'Conversations', exact: true });
        const primary = (title: string) => table.getByRole('checkbox', { name: `Primary conversation: ${title}` });
        const details = page.locator('.chat-column--main').getByTestId('conversation-details');
        const create = async (title: string) => {
            const posted = page.waitForResponse(response => response.request().method() === 'POST'
                && response.url().endsWith('/hybridflow-runner/conversations'));
            await start.click();
            const response = await posted;
            expect(response.ok(), await response.text()).toBe(true);
            const chat = await response.json();
            created.add(chat.id);
            expect(chat).toMatchObject({
                board: board.id, model: 'haiku', effort: 'medium', permissionMode: 'manual', agentVersion: { agentId: agent.id },
            });
            expect(chat.task).toBeUndefined();
            await expect(details).toContainText(chat.id);
            await patchConversation(chat.id, { title });
            return chat.id;
        };
        try {
            await page.goto(`hybridflow/boards/${board.slug}`);
            await expect(open).toBeDisabled();
            await start.click();
            const picker = page.getByRole('dialog', { name: 'New board conversation' });
            await expect(picker).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(picker).toHaveCount(0);
            await settings();
            await expect(table).toContainText('No conversations yet.');
            const row = page.getByRole('group', { name: 'Defaults for new AI tasks and board conversations' });
            const choose = row.getByRole('button', { name: 'Agent', exact: true });
            await expect(choose).toHaveCSS('height', '23px');
            await expect(row.locator('.kiao-form-row')).toHaveCSS('column-gap', '7px');
            const medium = button(`${agent.name} · Claude Code / haiku · Medium effort`);
            await choose.click();
            await medium.click();
            await expect(choose).toContainText(agent.name);
            const permission = row.getByRole('combobox', { name: 'Permission mode' });
            await permission.press('ArrowDown');
            await page.getByRole('option', { name: 'Manual', exact: true }).click();
            const defaults = { agent: agent.id, harness: 'claude', model: 'haiku', effort: 'medium', permission: 'manual' };
            await expect.poll(async () => (await read()).board.aiDefaults).toEqual(defaults);
            await button('Conversation').click();
            await expect(picker).toBeVisible();
            await expect(medium).toHaveAttribute('aria-pressed', 'true');
            await page.keyboard.press('Escape');
            await expect(picker).toHaveCount(0);
            await page.reload();
            const a = await create('First board conversation');
            await expect(open).toBeEnabled();
            await open.click();
            await expect(details).toContainText(a);
            const b = await create('Second board conversation');
            await expect(menu).toHaveAttribute('aria-haspopup', 'menu');
            await menu.click();
            await page.getByRole('menuitem', { name: 'First board conversation' }).click();
            await expect(details).toContainText(a);
            await settings();
            await primary('First board conversation').check();
            await expect.poll(async () => (await read()).board.chat).toBe(a);
            await primary('Second board conversation').check();
            await expect(primary('First board conversation')).not.toBeChecked();
            await expect.poll(async () => (await read()).board.chat).toBe(b);
            await expect.poll(async () => (await read()).board.secondaryChats).toEqual([a]);
            await menu.click();
            await expect(page.getByRole('menuitem').first()).toHaveAccessibleName('Second board conversation');
            await page.keyboard.press('Escape');
            await primary('Second board conversation').uncheck();
            await expect.poll(async () => (await read()).board.chat).toBeUndefined();
            await button('Remove Second board conversation').click();
            await page.getByRole('dialog', { name: 'Remove “Second board conversation”?' })
                .getByRole('button', { name: 'Archive' }).click();
            await button('Restore Second board conversation').click();
            await expect(button('Restore Second board conversation')).toHaveCount(0);
            await button('Unlink First board conversation').click();
            await expect(open).toBeEnabled();
            await expect.poll(async () => (await read()).board.secondaryChats).toEqual([b]);
            expect((await read()).flowNodes).toEqual([]);
            await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 80, y: 105 } });
            await page.getByRole('menuitem', { name: 'New AI node' }).click();
            await expect.poll(async () => (await read()).flowNodes[0]?.settings).toEqual(defaults);
            await expect(page.getByTestId('flow-node-panel')).toBeVisible();
            await settings();
            await button('Clear agent').click();
            await expect.poll(async () => (await read()).board.aiDefaults).toEqual({ permission: 'manual' });
            expect((await read()).flowNodes[0].settings).toEqual(defaults);
            await open.click();
            await expect(details).toContainText(b);
            await expect(details).toBeVisible();
            await expect(page.getByRole('switch', { name: 'Filter conversations by board' })).toBeChecked();
        } finally {
            await request.delete(url);
        }
    });

    test('opens linked tasks from selected and pinned conversations', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const agent = await publishTestAgent(request, { name: 'Task navigation reviewer', harness: 'claude' });
        agents.add(agent.id);
        const selected = await seedConversation(request, agent.id, 'Review discussion');
        const pinned = await seedConversation(request, agent.id, 'Planning discussion');
        await patchConversation(pinned.id, { pinned: true });

        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const response = await request.post(boards, { data: { name: `Task links ${crypto.randomUUID()}` } });
        expect(response.ok(), await response.text()).toBe(true);
        const { board } = await response.json();
        const boardApi = `${boards}/${board.slug}`;
        const openSelectedTask = page.locator(PANEL.SWITCHER).getByRole('button', { name: 'Open task' });
        const openPinnedTask = page.locator(PANEL.PINNED_HEADER, { hasText: pinned.title })
            .getByRole('button', { name: 'Open task' });
        const taskTitle = page.getByTestId('flow-node-panel').getByTestId('flow-node-title');

        try {
            await page.setViewportSize({ width: 980, height: 700 });
            await page.goto(FOLDER);
            await openChatPanel(page);
            await page.getByRole('switch', { name: 'Filter conversations by board' }).uncheck();
            await selectConversation(page, selected.title);
            await expect(openSelectedTask).toHaveCount(0);
            await expect(openPinnedTask).toHaveCount(0);

            const added = await request.post(`${boardApi}/flow-nodes`, { data: { flowNodes: [
                { title: 'Review the draft', type: 'ai', chat: selected.id },
                { title: 'Plan the release', type: 'human', chat: pinned.id },
                { title: 'Plan the follow-up', type: 'ai', secondaryChats: [pinned.id] },
            ] } });
            expect(added.ok(), await added.text()).toBe(true);
            const { flowNodes: [review, , followUp] } = await added.json();

            await openSelectedTask.focus();
            await expect(page.getByRole('tooltip', { name: 'Open task' })).toBeVisible();
            await openSelectedTask.press('Enter');
            await expect(page).toHaveURL(new RegExp(`/hybridflow/boards/${board.slug}/flow-nodes/${review.id}$`));
            await expect(taskTitle).toHaveValue('Review the draft');

            await page.getByRole('button', { name: 'Tools', exact: true }).click();
            await page.getByRole('menuitem', { name: /^Theme\b/ }).hover();
            await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
            await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
            await openChatPanel(page);
            await openPinnedTask.click();
            await page.getByRole('menuitem', { name: /^Plan the follow-up/ }).click();
            await expect(page).toHaveURL(new RegExp(`/hybridflow/boards/${board.slug}/flow-nodes/${followUp.id}$`));
            await expect(taskTitle).toHaveValue('Plan the follow-up');

            await openChatPanel(page);
            await expect(openSelectedTask).toBeVisible();
            const unlinked = await request.patch(`${boardApi}/flow-nodes/${review.id}`, {
                data: { conversation: { id: selected.id, action: 'unlink' } },
            });
            expect(unlinked.ok(), await unlinked.text()).toBe(true);
            await expect(openSelectedTask).toHaveCount(0);
            await expect(openPinnedTask).toBeVisible();
        } finally {
            await request.delete(boardApi);
        }
    });

    test('promotes a conversation fork and archives its source on the filtered board', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const agent = await publishTestAgent(request, { name: 'Fork reviewer', harness: 'claude' });
        agents.add(agent.id);
        const source = await seedConversation(request, agent.id, 'Original review');
        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const { board } = await (await request.post(boards, { data: { name: `Forks ${crypto.randomUUID()}` } })).json();
        const boardUrl = `${boards}/${board.slug}`;
        try {
            const added = await request.post(`${boardUrl}/flow-nodes`, {
                data: { flowNodes: [{ type: 'human', title: 'Review', chat: source.id }] },
            });
            expect(added.ok(), await added.text()).toBe(true);
            // Present the source as an older transcript so the whole-conversation fork is available.
            await page.route('**/hybridflow-runner/conversations?archived=true', async route => {
                const response = await route.fetch();
                const list: Conversation[] = await response.json();
                await route.fulfill({ json: list.map(c => c.id === source.id ? { ...c, agentVersion: undefined } : c) });
            });
            await page.goto(`hybridflow/boards/${board.slug}`);
            await openChatPanel(page);
            await selectConversation(page, source.title);
            await page.getByRole('button', { name: 'Fork with an agent' }).click();
            const dialog = page.getByRole('dialog', { name: 'Fork with an agent' });
            const group = dialog.getByRole('radiogroup', { name: 'Task association', exact: true });
            await expect(group.getByRole('radio', { name: 'Secondary', exact: true })).toBeChecked();
            await group.getByRole('radio', { name: 'Primary', exact: true }).check();
            await dialog.getByRole('checkbox', { name: 'Archive the source conversation', exact: true }).check();
            await dialog.getByRole('button', { name: `${agent.name} · Claude Code / haiku · Low effort`, exact: true }).click();
            const reply = page.waitForResponse(response => response.url().endsWith(`/conversations/${source.id}/fork`));
            await dialog.getByRole('button', { name: 'Fork conversation', exact: true }).click();
            const response = await reply;
            expect(response.status(), await response.text()).toBe(201);
            const fork = await response.json();
            created.add(fork.id);
            expect(fork).toMatchObject({ model: 'haiku', effort: 'low', agentVersion: { resolvedEffort: 'low' } });
            await expect(dialog).toHaveCount(0);
            await expect(page.getByRole('switch', { name: 'Filter conversations by board' })).toBeChecked();
            await expect(page.locator('.chat-column--main').getByTestId('conversation-details')).toContainText(fork.id);
            const { flowNodes: [task] } = await (await request.get(boardUrl)).json();
            expect(task).toMatchObject({ chat: fork.id, secondaryChats: [source.id] });
            expect(fork.task).toMatchObject({ board: board.slug, flowNodeId: task.id });
            expect((await listConversations(true)).find(c => c.id === source.id)?.archived).toBe(true);
        } finally {
            await request.delete(boardUrl);
        }
    });

    test('manages task conversations from Options and starts one from the card menu', async ({ page, request }) => {
        test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
        const agent = await publishTestAgent(request, { name: 'Task reviewer', harness: 'claude' });
        agents.add(agent.id);
        const primary = await seedConversation(request, agent.id, 'Original conversation');
        const boards = `${workerApi()}/hybridflow-runner/boards`;
        const { board } = await (await request.post(boards, {
            data: { name: `Task chats ${crypto.randomUUID()}`, values: { release: 'Explorer' } },
        })).json();
        const nodeId = crypto.randomUUID();
        const boardUrl = `${boards}/${board.slug}`;
        const title = 'Review the final accessibility and navigation changes for {{board.release}}';
        const body = '## Review the draft\n\n- Check the references.\n- Read `/works/notes.md`.';
        const openOptions = async () => {
            await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${nodeId}`);
            await page.getByRole('tab', { name: 'Options', exact: true }).click();
        };
        const table = page.getByRole('table', { name: 'Conversations', exact: true });
        const check = (title: string) => table.getByRole('checkbox', { name: `Primary conversation: ${title}` });
        const composer = page.locator('.chat-column--main').locator(PANEL.COMPOSER);
        const option = (name: string) =>
            page.getByRole('region', { name: 'Task conversations' }).getByRole('button', { name, exact: true });
        const startConversation = async (name: string) => {
            const dialog = page.getByRole('dialog', { name, exact: true });
            const selected = page.waitForResponse(response => response.request().method() === 'POST'
                && response.url().endsWith('/hybridflow-runner/conversations'));
            await dialog.getByRole('button', { name: `${agent.name} · Claude Code / haiku · Medium effort`, exact: true }).click();
            const response = await selected;
            expect(response.ok(), await response.text()).toBe(true);
            const conversation = await response.json() as Conversation;
            created.add(conversation.id);
            expect(conversation).toMatchObject({
                title: 'Sec: Review the final accessibility and navigation changes for Explorer',
                folder: 'works', model: 'haiku', effort: 'medium', agentVersion: { agentId: agent.id }, task: { flowNodeId: nodeId },
            });
            await expect(page.locator('.chat-column--main').getByTestId('conversation-details')).toContainText(conversation.id);
            return conversation;
        };
        try {
            const node = await request.post(`${boardUrl}/flow-nodes`, {
                data: { flowNodes: [{ id: nodeId, title, type: 'human', body, chat: primary.id, settings: { folder: '/works' } }] },
            });
            expect(node.ok(), await node.text()).toBe(true);
            await openOptions();
            await expect(check(primary.title)).toBeChecked();
            await option('Conversation').click();
            const secondary = await startConversation('Conversation');
            await expect(composer).toHaveValue('');

            await openOptions();
            await expect(check(secondary.title)).not.toBeChecked();
            await check(secondary.title).check();
            await expect(check(primary.title)).not.toBeChecked();
            await check(secondary.title).uncheck();
            await expect(check(primary.title)).not.toBeChecked();
            await expect(check(secondary.title)).not.toBeChecked();
            await table.getByRole('button', { name: `Remove ${secondary.title}` }).click();
            const removal = page.getByRole('dialog', { name: `Remove “${secondary.title}”?` });
            await removal.getByRole('button', { name: 'Archive' }).click();
            await expect(table.getByText('Task reviewer · Archived')).toBeVisible();
            await table.getByRole('button', { name: secondary.title, exact: true }).click();
            const preview = page.getByRole('dialog', { name: secondary.title });
            await expect(preview.getByText('No messages in this conversation.')).toBeVisible();
            await preview.getByRole('button', { name: 'Close' }).click();
            await table.getByRole('button', { name: `Remove ${secondary.title}` }).click();
            await expect(removal.getByRole('button', { name: 'Archive' })).toBeDisabled();
            await removal.getByRole('button', { name: 'Delete' }).click();
            await expect(check(secondary.title)).toHaveCount(0);
            await expect(check(primary.title)).toBeVisible();
            const stored = await (await request.get(boardUrl)).json();
            expect(stored.flowNodes[0].chat).toBeFalsy();
            expect(stored.flowNodes[0].secondaryChats).toEqual([primary.id]);
            expect((await listConversations(true)).map(item => item.id)).not.toContain(secondary.id);

            const prompt = `The description of the initial task (/hybridflow/boards/${board.slug}/flow-nodes/${nodeId}) was:\n\n${body}`;
            await option('Forward content').click();
            const withContent = await startConversation('Forward content');
            await expect(composer).toHaveValue(prompt);

            await page.goto(`hybridflow/boards/${board.slug}`);
            await page.getByTestId('flow-node-card').click({ button: 'right' });
            const label = 'Start a conversation';
            await page.getByRole('menuitem', { name: label, exact: true }).click();
            const fromMenu = await startConversation(label);
            await expect(composer).toHaveValue(prompt);
            await expect(composer).toBeEditable();
            const updated = await (await request.get(boardUrl)).json();
            expect(updated.flowNodes[0].secondaryChats).toEqual([primary.id, withContent.id, fromMenu.id]);

            await page.getByTestId('flow-node-card').click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Remove node…' }).click();
            await page.getByRole('dialog', { name: /^Remove “Review the final accessibility/ }).getByRole('button', { name: 'Delete' }).click();
            const linked = page.getByRole('dialog', { name: 'Remove 3 linked conversations too?' });
            await linked.getByRole('button', { name: 'Archive' }).click();
            const linkedIds = [primary.id, withContent.id, fromMenu.id];
            await expect.poll(async () => (await listConversations(true))
                .filter(item => linkedIds.includes(item.id) && item.archived).length).toBe(linkedIds.length);
        } finally {
            await request.delete(boardUrl);
        }
    });

    test('archives and deletes batches from a scrollable conversation list', async ({ page, request }) => {
        const agent = await publishTestAgent(request, { name: 'Batch conversation reviewer', harness: 'claude' });
        agents.add(agent.id);

        const seed = (title: string) => seedConversation(request, agent.id, title);
        const listed = await seed('E2E batch listed');
        const pinned = await seed('E2E batch pinned');
        const archived = await seed('E2E batch already archived');
        await patchConversation(pinned.id, { pinned: true });
        await patchConversation(archived.id, { archived: true });
        const fillers = await Promise.all(Array.from({ length: 16 }, (_, index) => seed(`E2E batch filler ${index}`)));
        const fillerIds = new Set(fillers.map(conversation => conversation.id));
        const orderedFillers = (await listConversations()).filter(conversation => fillerIds.has(conversation.id));
        const middle = orderedFillers[Math.floor(orderedFillers.length / 2)];

        await page.setViewportSize({ width: 980, height: 500 });
        await page.goto(FOLDER);
        await openChatPanel(page);
        await page.locator(PANEL.CONVERSATION_SELECT).click();
        await page.getByRole('combobox', { name: 'Conversation' }).fill(middle.title);
        await page.locator(PANEL.CONVERSATION_OPTION).getByText(middle.title, { exact: true }).click();

        const pinnedHeader = page.locator(PANEL.PINNED_HEADER, { hasText: pinned.title });
        await page.getByRole('toolbar', { name: 'Conversations' }).locator(action('Manage conversations')).click();
        const manager = page.getByRole('dialog', { name: 'Manage conversations' });
        const list = manager.getByRole('list', { name: 'Conversations' });
        const remove = manager.getByRole('button', { name: 'Remove selected conversations' });
        const rowName = (conversation: Conversation) => new RegExp(`^${conversation.title}\\b`);
        const row = (conversation: Conversation) => list.getByRole('button', { name: rowName(conversation) });
        const checkbox = (conversation: Conversation) => list.getByRole('checkbox', { name: rowName(conversation) });
        const preview = manager.getByRole('region', { name: 'Conversation preview' });
        const previewed = row(middle);
        await expect(previewed).toHaveAttribute('aria-pressed', 'true');
        await expect(previewed).toBeInViewport({ ratio: 1 });
        await expect.poll(() => previewed.evaluate(button => {
            const row = button.getBoundingClientRect();
            const list = button.closest('ul')!.getBoundingClientRect();
            return Math.abs(row.top + row.height / 2 - (list.top + list.height / 2));
        })).toBeLessThan(3);
        await expect(preview.getByText('No messages in this conversation.')).toBeVisible();
        await expect(checkbox(middle)).not.toBeChecked();
        await expect(checkbox(archived)).toHaveAccessibleName(/Archived$/);
        await list.press('End');
        await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
        await expect(remove).toBeInViewport();

        await row(archived).click();
        await expect(row(archived)).toHaveAttribute('aria-pressed', 'true');
        await expect(checkbox(archived)).not.toBeChecked();
        await checkbox(listed).check();
        await expect(row(archived)).toHaveAttribute('aria-pressed', 'true');
        await checkbox(pinned).check();
        await remove.click();
        const removal = page.getByRole('dialog', { name: 'Remove 2 conversations?' });
        await removal.getByRole('button', { name: 'Cancel' }).click();
        expect(await conversationIds()).toEqual(expect.arrayContaining([listed.id, pinned.id]));
        await expect(checkbox(pinned)).toBeChecked();

        await remove.click();
        await removal.getByRole('button', { name: 'Archive' }).click();
        await expect(manager.getByText('2 conversations archived.')).toBeVisible();
        await expect(pinnedHeader).toHaveCount(0);
        await expect(checkbox(listed)).toHaveAccessibleName(/Archived$/);
        const activeIds = await conversationIds();
        expect(activeIds).not.toContain(listed.id);
        expect(activeIds).not.toContain(pinned.id);

        await checkbox(listed).check();
        await checkbox(archived).check();
        await remove.click();
        await expect(removal.getByRole('button', { name: 'Archive' })).toBeDisabled();
        await removal.getByRole('button', { name: 'Delete' }).click();
        await expect(manager.getByText('2 conversations deleted.')).toBeVisible();
        await expect(checkbox(listed)).toHaveCount(0);
        await expect(checkbox(archived)).toHaveCount(0);
        await expect(preview.getByText('Select a conversation to preview.')).toBeVisible();
        const registryIds = (await listConversations(true)).map(conversation => conversation.id);
        expect(registryIds).not.toContain(listed.id);
        expect(registryIds).not.toContain(archived.id);
        expect(registryIds).toEqual(expect.arrayContaining([pinned.id, ...fillers.map(conversation => conversation.id)]));
        created.delete(listed.id);
        created.delete(archived.id);
    });
});
