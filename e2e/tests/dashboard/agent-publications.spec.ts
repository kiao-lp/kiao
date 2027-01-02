import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, resetViewState, showMarkdownEditor, workerApi, type Locator } from '../harness';
import { removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

async function appendMarkdown(source: Locator, text: string) {
    await source.press('ControlOrMeta+End');
    await source.press('Enter');
    await source.page().keyboard.insertText(text);
}

async function choosePackageFile(editor: Locator, path: string) {
    const tree = editor.getByRole('tree', { name: 'File tree' });
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
        const folder = tree.getByRole('treeitem', { name: parts.slice(0, depth).join('/'), exact: true });
        if (await folder.getAttribute('aria-expanded') === 'false') await folder.press('ArrowRight');
    }
    await tree.getByRole('treeitem', { name: path, exact: true }).press('Enter');
}

const publicationCheck = process.env.E2E_APM_PUBLICATION === '1' ? 'TestPreparedPublicationAcrossMachines' : '';
const preview = 'runs an unpublished agent and confirms a push with a local dependency';
test(publicationCheck ? `${preview} · ${publicationCheck}` : preview, async ({ page, request }) => {
    test.setTimeout(60000);
    const scratch = mkdtempSync(join(tmpdir(), 'kiao-draft-agent-'));
    const repository = join(scratch, 'agent-preview.git');
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    const endpoint = `${workerApi()}/agentic-resources-api`;
    const conversations = `${workerApi()}/hybridflow-runner/conversations`;
    const name = `Local preview ${crypto.randomUUID()}`;
    let agentId: string | undefined;
    let chatId: string | undefined;
    try {
        git(scratch, 'init', '--bare', '-b', 'main', repository);
        const created = await request.post(`${endpoint}/agents`, {
            data: { repository, name, harnesses: ['claude'], instructions: 'Draft instructions.' },
        });
        expect(created.ok(), await created.text()).toBe(true);
        agentId = (await created.json()).id;
        const agentUrl = `${endpoint}/agents/${agentId}`;

        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        const row = page.getByTestId('agent-card').filter({ hasText: name });
        await row.getByTestId('edit-agent').click();
        const editor = page.getByTestId('package-editor');
        const identity = editor.getByText(`Agent · ${repository}`, { exact: true });
        await expect(editor.getByRole('tabpanel', { name: 'Overview' }).getByText(`Agent · ${repository}`, { exact: true })).toBeVisible();
        await editor.getByRole('tab', { name: 'Dependencies' }).click();
        const picker = editor.getByRole('combobox', { name: 'Link an MCP module' });
        await picker.fill('proof');
        await expect(page.locator('.ant-select-dropdown:visible').getByText('package-proof', { exact: true })).toBeVisible();
        await picker.press('Enter');
        const linked = editor.getByRole('table', { name: 'Linked MCP modules' });
        await expect(linked.getByRole('columnheader', { name: 'Local' })).toBeVisible();
        await expect(linked.getByRole('img', { name: /not backed up/ })).toBeVisible();
        const skill = editor.getByRole('combobox', { name: 'Link a skill' });
        await skill.fill('checklist');
        await expect(page.locator('.ant-select-dropdown:visible').getByText('review-checklist', { exact: true })).toBeVisible();
        await skill.press('Enter');
        await expect(editor.getByRole('button', { name: 'Unlink review-checklist' })).toBeVisible();
        await editor.getByRole('tab', { name: 'Diagnostics' }).click();
        await expect(identity).toBeHidden();
        const diagnostics = editor.getByRole('region', { name: 'MCP diagnostics' });
        await expect(diagnostics.getByText('package-proof · Unavailable')).toBeVisible();
        await expect(diagnostics.getByText(/server sent invalid JSON-RPC/)).toBeVisible();

        const right = page.getByTestId('tool-bar-side-right');
        if (await right.count() === 0) await page.getByTestId('bar-toggle-right').click();
        await right.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.getByRole('button', { name: 'New conversation', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'New conversation' });
        await dialog.getByRole('checkbox', { name: 'Use local draft' }).check();
        const [chat] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST'
                && new URL(response.url()).pathname.endsWith('/hybridflow-runner/conversations')),
            dialog.getByRole('button', { name: `${name} · Claude Code / haiku · Low effort`, exact: true }).click(),
        ]);
        expect(chat.status(), await chat.text()).toBe(201);
        const conversation = await chat.json();
        chatId = conversation.id;
        expect(conversation.effort).toBe('low');
        expect(conversation.agentVersion).toMatchObject({ agentId, draftId: expect.any(String), instructions: 'Draft instructions.' });
        expect(conversation.agentVersion.commit).toBeUndefined();
        await expect(page.getByTestId('conversation-details').locator('summary')).toContainText('Local draft');
        await expect(page.locator('.chat-textarea')).toBeEnabled();

        const publish = editor.getByRole('button', { name: 'Publish v1.0.0' });
        const warning = page.getByRole('dialog').filter({ hasText: 'Push an agent that requires Kiao?' });
        await publish.click();
        await expect(warning).toContainText('mcp-package-proof');
        await warning.getByRole('button', { name: 'Cancel' }).click();
        await expect(warning).toBeHidden();
        expect(git(repository, 'tag', '--list')).toBe('');
        expect((await (await request.get(agentUrl)).json()).published).toBeUndefined();
        await publish.click();
        await warning.getByRole('button', { name: 'Push to Git', exact: true }).click();
        await expect(row).toContainText('Published v1.0.0', { timeout: 30000 });
        expect(git(repository, 'tag', '--list')).toBe('v1.0.0');
        if (publicationCheck) {
            // Reuse the temporary publication while its skill and packaged server are still available.
            test.setTimeout(180000);
            await test.step('prepare the published package in a second worker state', () => {
                const root = join(__dirname, '../../..');
                const go = execFileSync(join(root, 'bin/find-go.sh'), { encoding: 'utf8' }).trim();
                const env: NodeJS.ProcessEnv = { ...process.env, GOWORK: 'off', GOTOOLCHAIN: 'local',
                    KIAO_APM_TEST_RESOURCE_URL: endpoint, KIAO_APM_TEST_AGENT_ID: agentId };
                delete env.GOROOT;
                const coverage = env.E2E_COVERAGE_DIR ? ['-covermode=set',
                    '-coverprofile=' + join(env.E2E_COVERAGE_DIR, 'publication.cover'),
                    '-coverpkg=' + env.E2E_WORKER_COVERAGE_PACKAGES] : [];
                const run = spawnSync(go, ['test', ...coverage, '-count=1', '-json', '-run', `^${publicationCheck}$`,
                    './internal/hybridflow-runner/boards'], {
                    cwd: join(root, 'operation/worker'), env, encoding: 'utf8', timeout: 110000,
                });
                // A filtered Go invocation also exits zero when the test is absent or skipped.
                if (run.error) throw run.error;
                const pkg = 'kiao/worker/internal/hybridflow-runner/boards';
                const actions = run.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
                    .filter(event => event.Package === pkg && event.Test === publicationCheck &&
                        ['pass', 'fail', 'skip'].includes(event.Action)).map(event => event.Action);
                if (actions.length === 1) test.info().annotations.push({
                    type: 'go-' + actions[0], description: `${pkg} ${publicationCheck}`,
                });
                expect(run.status, run.stderr || run.stdout.slice(-1600)).toBe(0);
                expect(actions).toEqual(['pass']);
            });
        }
        expect(git(repository, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agents/skills', '.claude/skills')).toBe('');
        expect(git(repository, 'show', 'HEAD:apm.lock.yaml')).toContain('review-checklist/SKILL.md');
        await editor.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Package version', exact: true }) }).click();
        await page.locator('.ant-select-dropdown:visible').getByText('Published v1.0.0 (latest)', { exact: true }).click();
        await expect(diagnostics.getByText('package-proof · Unavailable')).toBeVisible();
        await editor.getByRole('tab', { name: 'Overview' }).click();
        await expect(editor.getByTestId('agent-publication')).toBeVisible();
    } finally {
        if (chatId) await request.delete(`${conversations}/${chatId}`);
        if (agentId) await removeTestAgent(request, agentId);
        rmSync(scratch, { recursive: true, force: true });
    }
});

test('publishes an agent edited from DCMS and confirms deletion of its clone', async ({ page, request }) => {
    const endpoint = () => `${workerApi()}/agentic-resources-api`;
    const api = async (path: string, method = 'GET', data?: unknown) => {
        const response = await request.fetch(`${endpoint()}${path}`, { method, data, timeout: 120000 });
        expect(response.ok(), await response.text()).toBeTruthy();
        return response.status() === 204 ? undefined : response.json();
    };
    const name = `Publication ${crypto.randomUUID()}`;
    const agent = await api('/agents', 'POST', { name, harnesses: ['codex'] });
    try {
        await page.goto('');
        await expect(page.getByTestId('browser-item-agentic-resource-management')).toBeVisible();
        await page.goto(`agentic-resource-management/agents/${agent.repository}/.apm/agents/${agent.repository}.agent.md`);
        await showMarkdownEditor(page);
        const source = page.locator('.cm-content').first();
        await expect(source).toContainText(`name: ${agent.repository}`);
        await source.click();
        await page.keyboard.press('ControlOrMeta+End');
        await page.keyboard.insertText('First published orders.');
        await expect.poll(async () => (await api(`/agents/${agent.id}`)).instructions, { timeout: 15000 }).toBe('First published orders.');

        await page.goto('works');
        await expect(page.getByTestId('browser-item-works/alpha')).toBeVisible();
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        const catalogue = page.getByRole('menuitem', { name: /Agentic resources…$/ });
        await expect(catalogue).toBeVisible();
        await catalogue.click();
        const row = page.getByTestId('agent-card').filter({ hasText: name });
        await expect(row).toContainText('Unpublished');
        await row.getByTestId('edit-agent').click();
        const editor = page.getByTestId('package-editor');
        await expect(editor.getByRole('button', { name: 'Publish v0.1.0' })).toBeEnabled();
        await expect(editor.getByRole('button', { name: 'Publish v0.0.1' })).toBeEnabled();
        await editor.getByRole('button', { name: 'Publish v1.0.0' }).click();
        await expect(row).toContainText('Published v1.0.0', { timeout: 30000 });
        await expect(editor.getByRole('button', { name: 'Publish v1.0.1' })).toBeDisabled();
        expect((await request.post(`${endpoint()}/agents/${agent.id}/publish`)).status()).toBe(409);
        await editor.getByTestId('agent-instructions').fill('Second published orders.');
        await expect.poll(async () => (await api(`/agents/${agent.id}`)).instructions).toBe('Second published orders.');
        expect((await api(`/agents/${agent.id}`)).published.instructions).toBe('First published orders.');
        await editor.getByRole('button', { name: 'Publish v1.0.1' }).click();
        await expect(row).toContainText('Published v1.0.1', { timeout: 30000 });
        await editor.getByTestId('agent-instructions').fill('Third published orders.');
        await expect.poll(async () => (await api(`/agents/${agent.id}`)).instructions).toBe('Third published orders.');
        await editor.getByRole('button', { name: 'Publish v1.1.0' }).click();
        await expect(row).toContainText('Published v1.1.0', { timeout: 30000 });
        const versions = (await api(`/agents/${agent.id}/versions`)).versions;
        expect(versions.map((one: any) => [one.version, one.instructions])).toEqual([
            ['1.0.0', 'First published orders.'], ['1.0.1', 'Second published orders.'], ['1.1.0', 'Third published orders.'],
        ]);
        expect(versions.every((one: any) => /^[0-9a-f]{40}$/.test(one.commit))).toBeTruthy();
        expect(versions.map((one: any) => one.tag)).toEqual(['v1.0.0', 'v1.0.1', 'v1.1.0']);
        const bundle = await api(`/agents/${agent.id}/packages/${versions[1].commit}`);
        expect(bundle.files[`${bundle.project}/apm.lock.yaml`]).toBeTruthy();
        await editor.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Package version', exact: true }) }).click();
        const firstPublication = page.locator('.ant-select-dropdown:visible').getByText('Published v1.0.0', { exact: true });
        await expect(firstPublication).toBeVisible();
        await firstPublication.click();
        await expect(editor.getByTestId('agent-publication')).toContainText('First published orders.');
        await page.getByTestId('central-panel-package-editor-close').click();
        await row.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Delete local clone' }).click();
        const confirmation = page.getByRole('dialog').filter({ hasText: `Delete ${name}?` });
        await expect(confirmation).toContainText('no remote');
        await confirmation.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(row).toHaveCount(0);
        expect((await request.get(`${endpoint()}/agents/${agent.id}`)).status()).toBe(404);
    } finally {
        const status = await request.get(`${endpoint()}/agents/${agent.id}/deletion`);
        if (status.ok()) await api(`/agents/${agent.id}?confirmation=${(await status.json()).confirmation}`, 'DELETE');
    }
});

test('pulls remote commits into an agent draft and reports a refused pull', async ({ page, request }) => {
    test.setTimeout(120000);
    const scratch = mkdtempSync(join(tmpdir(), 'kiao-pull-agent-'));
    const repository = join(scratch, 'agent-pull.git');
    const peer = join(scratch, 'peer');
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    const endpoint = `${workerApi()}/agentic-resources-api`;
    const name = `Pull ${crypto.randomUUID()}`;
    let agentId: string | undefined;
    try {
        git(scratch, 'init', '--bare', '-b', 'main', repository);
        const created = await request.post(`${endpoint}/agents`, {
            data: { repository, name, harnesses: ['codex'] },
        });
        expect(created.ok(), await created.text()).toBe(true);
        const agent = await created.json();
        agentId = agent.id;
        const agentUrl = `${endpoint}/agents/${agentId}`;
        const definition = `.apm/agents/${agent.project}.agent.md`;

        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        const row = page.getByTestId('agent-card').filter({ hasText: name });
        const edit = row.getByTestId('edit-agent');
        await edit.click();
        const editor = page.getByTestId('package-editor');
        const close = page.getByTestId('central-panel-package-editor-close');
        const pull = editor.getByRole('button', { name: 'Pull', exact: true });
        await expect(pull).toBeDisabled();

        git(scratch, 'clone', repository, peer);
        git(peer, 'config', 'user.name', 'KIAO E2E');
        git(peer, 'config', 'user.email', 'kiao@example.com');
        appendFileSync(join(peer, definition), 'Pulled instructions.\n');
        git(peer, 'commit', '--all', '-m', 'feat: add pulled instructions');
        git(peer, 'push', 'origin', 'HEAD');

        await close.click();
        await edit.click();
        await expect(pull).toBeEnabled({ timeout: 15000 });
        await pull.click();
        await expect(editor.getByTestId('agent-instructions')).toHaveValue(/Pulled instructions\./, { timeout: 30000 });
        await expect(pull).toBeDisabled();

        const local = await request.patch(agentUrl, { data: { instructions: 'Uncommitted local instructions.' } });
        expect(local.ok(), await local.text()).toBe(true);
        appendFileSync(join(peer, definition), 'Remote-only change.\n');
        git(peer, 'commit', '--all', '-m', 'feat: change pulled instructions');
        git(peer, 'push', 'origin', 'HEAD');

        await close.click();
        await edit.click();
        await expect(pull).toBeEnabled({ timeout: 15000 });
        await pull.click();
        const report = editor.getByRole('alert').filter({ hasText: 'Could not pull the package' });
        await expect(report).toContainText('would overwrite local changes', { timeout: 30000 });
    } finally {
        if (agentId) await removeTestAgent(request, agentId);
        rmSync(scratch, { recursive: true, force: true });
    }
});

test('filters, edits and publishes skills and MCP modules', async ({ page, request }) => {
    await page.goto('works');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const catalogueItem = page.getByRole('menuitem').filter({ hasText: 'Agentic resources' });
    await expect(catalogueItem).toHaveText('Agentic resources…');
    await catalogueItem.click();
    const catalogue = page.getByTestId('agentic-resources-panel');
    await expect(catalogue.getByRole('tab', { name: 'Agents', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(catalogue.getByTestId('skill-card')).toHaveCount(0);
    await expect(catalogue.getByTestId('mcp-card')).toHaveCount(0);
    const cases = [
        { kind: 'skill', tab: 'Skills', name: 'review-checklist', repository: 'skill-review-checklist', version: '1.1.0',
            path: 'SKILL.md', edit: 'Review the release notes.', description: 'Review a change against its requirements.' },
        { kind: 'mcp', tab: 'MCP', name: 'mcp-package-proof', repository: 'mcp-package-proof', version: '2.0.0',
            path: 'apm.yml', edit: 'description: MCP configuration for publication tests.', description: 'MCP configuration for agent package tests.' },
    ];
    const resourceFile = (repository: string, path: string) =>
        `${workerApi()}/agentic-resources-api/agentic-resources/${repository}/file?path=${path}`;
    for (const { kind, tab, name, repository, version, path, edit, description } of cases) {
        await catalogue.getByRole('tab', { name: tab, exact: true }).click();
        const row = catalogue.getByTestId(`${kind}-card`).filter({ hasText: name });
        await expect(row).toContainText('Unpublished');
        await expect(catalogue.getByTestId(`${kind === 'skill' ? 'mcp' : 'skill'}-card`)).toHaveCount(0);
        await row.getByRole('button', { name, exact: true }).click();
        await expect(row.getByTestId(`${kind}-description-text`)).toHaveText(description);
        await row.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
        const editor = page.getByRole('dialog', { name: `Edit ${name}`, exact: true });
        const source = editor.getByRole('textbox', { name: 'Resource source' });
        if (kind === 'skill') {
            const preview = editor.locator('.configured-markdown-container');
            const markdown = editor.locator('.cm-content');
            await expect(preview).toBeVisible();
            await expect(markdown).toHaveCount(0);
            await editor.getByRole('button', { name: 'Show Editor', exact: true }).press('Enter');
            await expect(markdown).toBeVisible();
            await editor.getByRole('button', { name: 'Hide Preview', exact: true }).click();
            await expect(preview).toHaveCount(0);
            await appendMarkdown(markdown, `## ${edit}`);
            await editor.getByRole('button', { name: 'Show Preview', exact: true }).click();
            await expect(preview.getByRole('heading', { name: edit })).toBeVisible();
            await choosePackageFile(editor, 'apm.yml');
            await expect(source).toHaveValue(/version: ['"]?1\.0\.0/);
        } else {
            await expect(source).toBeEnabled();
            await source.fill((await source.inputValue()).replace(`description: ${description}`, edit));
        }
        await editor.getByRole('button', { name: `Publish v${version}`, exact: true }).click();
        await expect(editor.getByText(`Draft · Published v${version}`, { exact: true })).toBeVisible();
        const saved = await request.get(resourceFile(repository, path));
        expect(saved.ok(), await saved.text()).toBeTruthy();
        expect((await saved.json()).content).toContain(edit);
        const manifest = await request.get(resourceFile(repository, 'apm.yml'));
        expect((await manifest.json()).content).toMatch(new RegExp(`version: ['"]?${version.replaceAll('.', '\\.')}`));
        await editor.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(row).toContainText(`Published v${version}`);
    }

    await catalogue.getByRole('tab', { name: 'Skills', exact: true }).click();
    await catalogue.getByRole('button', { name: 'Edit review-checklist', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit review-checklist', exact: true });
    await expect(editor.getByText('Draft · Published v1.1.0', { exact: true })).toBeVisible();
    await expect(editor.getByRole('heading', { name: 'Review the release notes.' })).toBeVisible();
    await expect(editor.locator('.cm-content')).toHaveCount(0);
});

test('edits a managed agent and publishes its included resources', async ({ page, request }) => {
    test.setTimeout(60000);
    const scratch = mkdtempSync(join(tmpdir(), 'kiao-package-editor-'));
    const repository = join(scratch, 'agent-resource-author.git');
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    const endpoint = `${workerApi()}/agentic-resources-api`;
    const name = `Resource author ${crypto.randomUUID()}`;
    let agentId: string | undefined;
    try {
        git(scratch, 'init', '--bare', '-b', 'main', repository);
        const created = await request.post(`${endpoint}/agents`, {
            data: { name, repository, harnesses: ['codex'] },
        });
        expect(created.ok(), await created.text()).toBe(true);
        const agent = await created.json();
        agentId = agent.id;
        const definition = `.apm/agents/${agent.project}.agent.md`;
        const skill = '.apm/skills/release-review/SKILL.md';
        const instructions = '.apm/instructions/review.instructions.md';

        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        const row = page.getByTestId('agent-card').filter({ hasText: name });
        await row.getByTestId('edit-agent').click();
        const editor = page.getByRole('dialog', { name: `Edit ${name}`, exact: true });
        const resourcesTab = editor.getByRole('tab', { name: 'Resources' });
        const source = editor.locator('.cm-content');
        const preview = editor.locator('.configured-markdown-container');
        const showEditor = editor.getByRole('button', { name: 'Show Editor', exact: true });
        const add = async (type: 'Skill' | 'Instructions' | 'File', input: string) => {
            await editor.getByRole('button', { name: 'Add resource', exact: true }).click();
            const modal = page.getByRole('dialog', { name: 'Add resource', exact: true });
            if (type !== 'Skill') {
                await modal.getByRole('combobox', { name: 'Resource type' }).click();
                await page.locator('.ant-select-dropdown:visible').getByText(type, { exact: true }).click();
            }
            await modal.getByRole('textbox', { name: type === 'File' ? 'File path' : 'Resource name' }).fill(input);
            await modal.getByRole('button', { name: 'Create', exact: true }).click();
            await expect(modal).toBeHidden();
        };

        await editor.getByTestId('agent-instructions').fill('Standing guidance.');
        await resourcesTab.click();
        await choosePackageFile(editor, definition);
        await expect(preview).toContainText('Standing guidance.');
        await showEditor.click();
        await appendMarkdown(source, 'Follow the release checklist.');
        await editor.getByRole('tab', { name: 'Overview' }).click();
        await expect(editor.getByTestId('agent-instructions')).toHaveValue(/Follow the release checklist\./);

        await resourcesTab.click();
        await add('Skill', 'release-review');
        await showEditor.click();
        await expect(source).toContainText('name: release-review');
        await appendMarkdown(source, 'Check the release notes.');
        await add('Instructions', 'review');
        await showEditor.click();
        await expect(source).toContainText(/description:.*review/);
        await appendMarkdown(source, 'Review the changes for omissions.');
        await editor.getByRole('treeitem', { name: instructions, exact: true }).click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Rename file', exact: true }).click();
        const rename = page.getByRole('dialog', { name: 'Rename resource file', exact: true });
        const renamed = instructions.replace('review.', 'release.');
        await rename.getByRole('textbox', { name: 'File path' }).fill(renamed);
        await rename.getByRole('button', { name: 'Rename', exact: true }).click();
        await expect(preview).toContainText('Review the changes for omissions.');
        await expect(source).toHaveCount(0);

        await add('File', 'draft-notes.md');
        await showEditor.click();
        await expect(source).toHaveText('');
        await editor.getByRole('treeitem', { name: 'draft-notes.md', exact: true }).press('Shift+F10');
        await page.getByRole('menuitem', { name: 'Delete file', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'Delete resource file?', exact: true });
        await expect(confirm).toContainText('draft-notes.md');
        await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(confirm).toBeHidden();

        await editor.getByRole('button', { name: 'Publish v1.0.0', exact: true }).click();
        await expect(row).toContainText('Published v1.0.0', { timeout: 30000 });
        const files = git(repository, 'ls-tree', '-r', '--name-only', 'v1.0.0').split('\n');
        expect(files).toEqual(expect.arrayContaining([skill, renamed]));
        expect(files).not.toContain(instructions);
        expect(files).not.toContain('draft-notes.md');
        expect(git(repository, 'show', `v1.0.0:${skill}`)).toContain('Check the release notes.');
        expect(git(repository, 'show', `v1.0.0:${renamed}`)).toContain('Review the changes for omissions.');
    } finally {
        if (agentId) await removeTestAgent(request, agentId);
        rmSync(scratch, { recursive: true, force: true });
    }
});

const dependencies = [
    {
        label: 'Skills', picker: 'Link a skill', option: 'review-checklist', search: 'checklist', editorName: 'review-checklist',
        isDeployed: (files: Record<string, string>) => Boolean(files['deployment/.agents/skills/skill-review-checklist/SKILL.md']),
    },
    {
        label: 'MCP modules', picker: 'Link an MCP module', option: 'package-proof', search: 'proof', editorName: 'mcp-package-proof',
        isDeployed: (files: Record<string, string>) => {
            const config = files['deployment/.mcp.json'];
            return !!config && Boolean(JSON.parse(Buffer.from(config, 'base64').toString('utf8')).mcpServers?.['package-proof']);
        },
    },
];

for (const dependency of dependencies) {
    test(`links and unlinks ${dependency.label} through the agent editor`, async ({ page, request }) => {
        const endpoint = `${workerApi()}/agentic-resources-api`;
        const name = `${dependency.label} ${crypto.randomUUID()}`;
        const created = await request.post(`${endpoint}/agents`, {
            data: { name, harnesses: ['codex'] },
        });
        expect(created.ok(), await created.text()).toBeTruthy();
        const { id } = await created.json();
        const agentUrl = `${endpoint}/agents/${id}`;
        try {
            await page.goto('works');
            await page.getByRole('button', { name: 'Tools', exact: true }).click();
            await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
            const row = page.getByTestId('agent-card').filter({ hasText: name });
            const edit = row.getByTestId('edit-agent');
            await edit.click();
            const editor = page.getByTestId('package-editor');
            const dependenciesTab = editor.getByRole('tab', { name: 'Dependencies' });
            await dependenciesTab.click();
            const section = editor.getByRole('region', { name: dependency.label });
            const empty = section.getByText(/^No .+ linked\.$/);
            await expect(empty).toBeVisible();
            const picker = section.getByRole('combobox', { name: dependency.picker });
            await picker.fill(dependency.search);
            await expect(page.locator('.ant-select-dropdown:visible').getByText(dependency.option, { exact: true })).toBeVisible();
            await picker.press('Enter');
            const unlink = section.getByRole('button', { name: `Unlink ${dependency.option}` });
            await expect(unlink).toBeVisible();
            const parent = page.getByTestId('central-panel-package-editor');
            await section.getByRole('button', { name: `Open ${dependency.option}`, exact: true }).click();
            const child = page.getByRole('dialog', { name: `Edit ${dependency.editorName}`, exact: true });
            await expect(dependency.label === 'Skills' ? child.getByRole('button', { name: 'Show Editor', exact: true })
                : child.getByRole('textbox', { name: 'Resource source' })).toBeVisible();
            await expect(parent).toBeHidden();
            await child.getByRole('button', { name: 'Close', exact: true }).click();
            await expect(parent.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute('aria-selected', 'true');

            const publish = async (bump: 'major' | 'patch', version: string) => {
                await editor.getByRole('button', { name: `Publish v${version}` }).click();
                await expect(row).toContainText(`Published v${version}`, { timeout: 30000 });
                const draft = await (await request.get(agentUrl)).json();
                const bundle = await request.get(`${agentUrl}/packages/${draft.published.commit}`);
                expect(bundle.ok(), await bundle.text()).toBeTruthy();
                return (await bundle.json()).files;
            };
            expect(dependency.isDeployed(await publish('major', '1.0.0'))).toBe(true);

            const close = page.getByTestId('central-panel-package-editor-close');
            await close.click();
            await edit.click();
            await expect(editor.getByRole('button', { name: 'Publish v1.0.1' })).toBeDisabled();
            await dependenciesTab.click();
            await unlink.click();
            await expect(empty).toBeVisible();
            expect(dependency.isDeployed(await publish('patch', '1.0.1'))).toBe(false);
        } finally {
            const status = await request.get(`${agentUrl}/deletion`);
            if (status.ok()) await request.delete(`${agentUrl}?confirmation=${(await status.json()).confirmation}`);
        }
    });
}
