import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, resetViewState, workerApi, type Page } from '../harness';
import { removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

async function newAgentDialog(page: Page) {
    await page.goto('works');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
    await page.getByTestId('new-agent').click();
    return page.getByRole('dialog', { name: 'New agent' });
}

test('checks the repository on blur and restores editing after a Git access error', async ({ page }) => {
    const scratch = mkdtempSync(join(tmpdir(), 'kiao-agent-missing-'));
    const repository = join(scratch, 'missing.git');
    let finishInspection!: () => void;
    const inspection = new Promise<void>(resolve => { finishInspection = resolve; });
    try {
        await page.route('**/api/agentic/agents/inspect-repository', async route => {
            await inspection;
            await route.continue();
        });
        const modal = await newAgentDialog(page);
        await expect(modal).toBeVisible();
        await expect(modal.getByRole('combobox')).toHaveCount(0);
        await expect(modal.locator('label')).toHaveText(['Git repository URL or path', /^Name/, 'Description', 'Standing instructions']);

        const repositoryInput = modal.getByRole('textbox', { name: 'Git repository URL or path' });
        await repositoryInput.fill(repository);
        await expect(repositoryInput).toBeEnabled();
        await repositoryInput.press('Tab');
        const fields = [
            repositoryInput,
            modal.getByRole('textbox', { name: 'Name', exact: true }),
            modal.getByRole('textbox', { name: 'Description', exact: true }),
            modal.getByRole('textbox', { name: 'Standing instructions', exact: true }),
        ];
        const create = modal.getByTestId('create-agent');
        await expect(modal.getByRole('status')).toHaveText('Checking Git repository…');
        await expect(create).toBeDisabled();
        for (const field of fields) await expect(field).toBeDisabled();

        finishInspection();
        await expect(modal.getByRole('alert')).toContainText('Could not access the Git repository.');
        await expect(repositoryInput).toHaveAttribute('aria-invalid', 'true');
        await expect(repositoryInput).toHaveValue(repository);
        for (const field of fields) await expect(field).toBeEnabled();
        await expect(create).toBeEnabled();
    } finally {
        finishInspection();
        rmSync(scratch, { recursive: true, force: true });
    }
});

for (const populated of [false, true]) {
    test(`initializes ${populated ? 'a populated' : 'an empty'} Git repository from Agents`, async ({ page, request }) => {
        const scratch = mkdtempSync(join(tmpdir(), 'kiao-agent-init-'));
        const project = `agent-${crypto.randomUUID()}`;
        const repository = join(scratch, `${project}.git`);
        const protectedFiles = {
            'README.md': '# Existing project\n',
            '.gitignore': '/.apm/\n/apm.yml\n/agent.json\n',
        };
        const base = `${workerApi()}/agentic-resources-api`;
        let id: string | undefined;
        try {
            git(scratch, 'init', '--bare', '-b', 'trunk', repository);
            if (populated) {
                const source = join(scratch, 'source');
                mkdirSync(source);
                git(source, 'init', '-b', 'trunk');
                for (const [path, content] of Object.entries(protectedFiles)) writeFileSync(join(source, path), content);
                git(source, 'add', '--all');
                git(source, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'initial project');
                git(source, 'tag', 'v1.0.0');
                git(source, 'push', repository, 'HEAD', '--tags');
            }

            const originalRefs = git(repository, 'for-each-ref');
            const modal = await newAgentDialog(page);
            const source = modal.getByRole('textbox', { name: 'Git repository URL or path' });
            await source.fill(repository);
            await source.press('Tab');
            await expect(modal.getByText('Repository exists and is uninitialized.')).toBeVisible();
            expect(git(repository, 'for-each-ref')).toBe(originalRefs);
            if (populated) {
                await modal.getByTestId('new-agent-name').fill(`Reviewer ${project}`);
                await modal.getByTestId('new-agent-instructions').fill('Review the changes.');
            }
            const [created] = await Promise.all([
                page.waitForResponse(response => response.request().method() === 'POST'
                    && new URL(response.url()).pathname === '/api/agentic/agents'),
                modal.getByTestId('create-agent').click(),
            ]);
            expect(created.status(), await created.text()).toBe(201);
            const agent = await created.json();
            id = agent.id;
            expect(agent).toMatchObject({ name: populated ? `Reviewer ${project}` : project, repository, project });
            expect(agent.published).toBeUndefined();
            await expect(modal).toBeHidden();
            const editor = page.getByRole('dialog', { name: `Edit ${agent.name}` });
            await expect(editor.getByRole('combobox', { name: 'Supported harnesses' })).toBeEnabled();

            const response = await request.get(`${base}/agentic-resources`);
            expect(response.ok(), await response.text()).toBeTruthy();
            const resources = await response.json();
            expect(resources).toContainEqual(expect.objectContaining({
                name: project, dirty: false, commit: git(repository, 'rev-parse', 'refs/heads/trunk').trim(),
            }));
            const metadata = JSON.parse(git(repository, 'show', 'HEAD:agent.json'));
            expect(metadata).toMatchObject({ id, name: agent.name, harnesses: ['claude', 'codex', 'muse', 'pi', 'vibe'] });
            expect(metadata).not.toHaveProperty('harness');
            expect(JSON.parse(git(repository, 'show', 'HEAD:apm.yml'))).toMatchObject({ name: project, version: '0.0.0' });
            const definition = git(repository, 'show', `HEAD:.apm/agents/${project}.agent.md`);
            expect(definition).not.toMatch(/^(model|model_reasoning_effort):/m);

            if (populated) {
                expect(definition).toContain('Review the changes.');
                for (const [path, content] of Object.entries(protectedFiles)) expect(git(repository, 'show', `HEAD:${path}`)).toBe(content);
                expect(git(repository, 'rev-parse', 'HEAD^')).toBe(git(repository, 'rev-parse', 'v1.0.0'));
                const released = await request.post(`${base}/agents/${id}/publish`, { timeout: 60000 });
                expect(released.status(), await released.text()).toBe(201);
                expect((await released.json()).published).toMatchObject({
                    version: '1.0.1', tag: 'v1.0.1', commit: git(repository, 'rev-parse', 'v1.0.1^{commit}').trim(),
                });
            } else {
                expect(git(repository, 'tag', '--list')).toBe('');
                expect(git(repository, 'show', 'HEAD:.gitignore')).toContain('apm_modules/');
            }
        } finally {
            if (id) {
                const deletion = await request.get(`${base}/agents/${id}/deletion`);
                if (deletion.ok()) await request.delete(`${base}/agents/${id}?confirmation=${(await deletion.json()).confirmation}`);
            }
            rmSync(scratch, { recursive: true, force: true });
        }
    });
}

test('previews an initialized repository and edits supported harnesses after import', async ({ page, request }) => {
    const repository = mkdtempSync(join(tmpdir(), 'kiao-agent-import-'));
    const id = crypto.randomUUID();
    const name = `Imported reviewer ${id}`;
    const endpoint = `${workerApi()}/agentic-resources-api/agents/${id}`;
    try {
        git(repository, 'init', '-b', 'main');
        const definitions = join(repository, '.apm', 'agents');
        mkdirSync(definitions, { recursive: true });
        writeFileSync(join(repository, 'agent.json'), JSON.stringify({ id, name, harness: 'codex', revision: 1 }));
        writeFileSync(join(repository, 'apm.yml'), 'name: agent-reviewer\nversion: 0.0.0\ntargets: [codex]\n');
        writeFileSync(join(definitions, 'agent-reviewer.agent.md'), '---\nname: agent-reviewer\ndescription: Review changes.\nmodel: legacy-model\nmodel_reasoning_effort: high\n---\nRead the diff.\n');
        git(repository, 'add', '--all');
        git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'agent fixture');
        const commit = git(repository, 'rev-parse', 'HEAD');

        const modal = await newAgentDialog(page);
        const source = modal.getByRole('textbox', { name: 'Git repository URL or path' });
        await modal.getByTestId('new-agent-name').fill('Draft name');
        await source.fill(repository);
        await source.press('Tab');
        await expect(modal.getByTestId('new-agent-name')).toHaveValue(name);
        for (const [field, value] of [
            [modal.getByTestId('new-agent-name'), name],
            [modal.getByTestId('new-agent-description'), 'Review changes.'],
            [modal.getByTestId('new-agent-instructions'), 'Read the diff.'],
        ] as const) {
            await expect(field).toHaveValue(value);
            await expect(field).toHaveAttribute('readonly', '');
        }
        await expect(source).toBeEditable();
        expect((await request.get(endpoint)).status()).toBe(404);

        await source.fill('');
        await expect(modal.getByTestId('new-agent-name')).toHaveValue('Draft name');
        await expect(modal.getByTestId('new-agent-name')).toBeEditable();
        await source.fill(repository);
        await source.press('Tab');
        await modal.getByRole('button', { name: 'Import', exact: true }).click();
        await expect(modal).toBeHidden();
        expect(git(repository, 'rev-parse', 'HEAD')).toBe(commit);

        const editor = page.getByRole('dialog', { name: `Edit ${name}` });
        const harnesses = editor.getByRole('combobox', { name: 'Supported harnesses' });
        await harnesses.press('ArrowDown');
        await page.locator('.ant-select-dropdown:visible').getByText('Claude Code', { exact: true }).click();
        await expect.poll(async () => (await (await request.get(endpoint)).json()).harnesses).toEqual(['claude', 'codex']);
        await page.locator('.ant-select-dropdown:visible').getByText('Mistral Vibe', { exact: true }).click();
        await expect.poll(async () => (await (await request.get(endpoint)).json()).harnesses).toEqual(['claude', 'codex', 'vibe']);
    } finally {
        await removeTestAgent(request, id);
        rmSync(repository, { recursive: true, force: true });
    }
});
