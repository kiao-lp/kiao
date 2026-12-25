import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, resetViewState, test, workerApi, workerStatePath } from '../harness';
import { removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

test('shows the relevant preparation state and clears a historical failure independently of the draft', async ({ page, request }) => {
    test.setTimeout(120000);
    const base = workerApi();
    const { rootPath } = await (await request.get(`${base}/storeInfo`)).json();
    expect(rootPath).toMatch(/\/kiao-e2e-/);
    const endpoint = `${base}/agentic-resources-api/agents`;
    const name = `Recovery ${crypto.randomUUID()}`;
    const created = await request.post(endpoint, { data: { name, harnesses: ['codex'] } });
    expect(created.ok(), await created.text()).toBeTruthy();
    const agent = await created.json();
    const resources = join(rootPath, 'agentic-resource-management');
    const project = join(resources, 'agents', agent.repository);
    const scratch = mkdtempSync(join(tmpdir(), 'kiao-package-recovery-'));
    const dep = `skill-proof-${agent.id}`;
    const managed = join(resources, 'dependencies', dep);
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const commit = (cwd: string) => git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'package fixture');
    try {
        const remote = `https://127.0.0.1:1/example/${dep}.git`;
        const skill = join(scratch, dep);
        mkdirSync(skill);
        writeFileSync(join(skill, 'apm.yml'), 'name: proof\nversion: 1.0.0\ndescription: Proof skill\n');
        writeFileSync(join(skill, 'SKILL.md'), '---\nname: proof\ndescription: Proof skill\n---\nLocal proof.\n');
        git(skill, 'init', '-q', '-b', 'main');
        git(skill, 'add', '.');
        commit(skill);
        git(skill, 'tag', 'v1.0.0');

        // Generate a genuine release lock in an isolated publisher cache.
        const author = join(scratch, 'publisher');
        mkdirSync(author);
        cpSync(join(project, '.apm'), join(author, '.apm'), { recursive: true });
        const manifest = { name: agent.repository, version: '1.2.6', description: 'Recovery fixture', targets: ['codex'] };
        const draftManifest = join(project, 'apm.yml');
        writeFileSync(draftManifest, JSON.stringify({ ...manifest, version: '1.2.5' }));
        git(project, 'add', 'agent.json', '.apm', 'apm.yml');
        commit(project);
        git(project, 'tag', 'v1.2.5');
        const olderCommit = git(project, 'rev-parse', 'v1.2.5');
        const olderFailure = await request.post(`${endpoint}/${agent.id}/packages/${olderCommit}/prepare`);
        expect(olderFailure.status(), await olderFailure.text()).toBe(400);

        writeFileSync(join(author, 'apm.yml'), JSON.stringify({ ...manifest, dependencies: { apm: [{ git: remote, ref: 'v1.0.0' }] } }));
        const rewrite = `url.${pathToFileURL(skill).href}.insteadOf`;
        execFileSync(process.env.KIAO_APM_BINARY || 'apm', ['install', '--no-frozen'], { cwd: author, env: {
            ...process.env, APM_CACHE_DIR: join(scratch, 'apm-cache'), GIT_ALLOW_PROTOCOL: 'file',
            GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: rewrite, GIT_CONFIG_VALUE_0: remote,
            GIT_CONFIG_KEY_1: rewrite, GIT_CONFIG_VALUE_1: remote.slice(0, -4),
        } });
        for (const file of ['apm.yml', 'apm.lock.yaml']) copyFileSync(join(author, file), join(project, file));
        git(project, 'add', 'agent.json', '.apm', 'apm.yml', 'apm.lock.yaml');
        commit(project);
        git(project, 'tag', 'v1.2.6');
        const sha = git(project, 'rev-parse', 'v1.2.6');
        const packageUrl = `${endpoint}/${agent.id}/packages/${sha}`;
        writeFileSync(draftManifest, JSON.stringify({ ...manifest, dependencies: { apm: [{ path: './missing-draft-skill' }] } }));
        const failed = await request.get(packageUrl);
        expect(failed.status(), await failed.text()).toBe(500);
        expect((await failed.json()).error).toContain(dep);

        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        await page.getByTestId('agent-card').filter({ hasText: name }).getByTestId('edit-agent').click();
        const editor = page.getByTestId('package-editor');
        const olderProblem = editor.getByRole('alert').filter({ hasText: `Last preparation of ${name} v1.2.5 failed` });
        const publicationProblem = editor.getByRole('alert').filter({ hasText: `Last preparation of ${name} v1.2.6 failed` });
        const latest = editor.getByText('Latest v1.2.6', { exact: true });
        const overview = editor.getByRole('tabpanel', { name: 'Overview' });
        const picker = editor.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Package version', exact: true }) });
        await expect(picker).toHaveText('Draft');
        await expect(latest).toBeVisible();
        await expect(overview.getByText('Agent · Local Git repository', { exact: true })).toBeVisible();
        await expect(publicationProblem).toBeVisible();
        await expect(olderProblem).toHaveCount(0);

        const selectVersion = async (label: string, commit?: string) => {
            await picker.click();
            // Ant Design measures the transparent list at full size, then scales it to zero as it opens.
            const dropdown = page.locator('.ant-select-dropdown:visible');
            await expect(dropdown).toHaveCSS('opacity', '1');
            await dropdown.getByRole('option', { name: label, exact: true }).click();
            await expect(picker).toHaveText(label);
            await expect(dropdown).toBeHidden();
            if (commit) await expect(overview.getByTestId('agent-publication')).toContainText(commit);
            else await expect(overview.getByRole('textbox', { name: 'Agent name' })).toBeEditable();
        };
        await selectVersion('Published v1.2.5 · Preparation failed', olderCommit);
        await expect(overview.getByLabel('Package ID')).toHaveText(agent.id);
        await expect(olderProblem).toBeVisible();
        await expect(olderProblem).toContainText('missing apm.lock.yaml');
        await expect(publicationProblem).toHaveCount(0);
        await olderProblem.getByRole('button', { name: 'Clear message' }).click();
        await expect(olderProblem).toHaveCount(0);
        await expect(picker).toHaveText('Published v1.2.5');
        await expect(editor.getByRole('status').filter({ hasText: 'missing apm.lock.yaml' })).toBeVisible();
        const afterClear = await (await request.get(`${endpoint}/${agent.id}/versions`)).json();
        expect(afterClear.versions[0].packageProblem.recorded).toBeUndefined();
        expect(afterClear.versions[1].packageProblem.recorded).toBe(true);
        await selectVersion('Published v1.2.6 (latest) · Preparation failed', sha);
        await expect(publicationProblem).toBeVisible();
        await expect(publicationProblem).toContainText(dep);
        await expect(olderProblem).toHaveCount(0);
        await selectVersion('Draft');

        const installDraft = async () => {
            await editor.getByRole('button', { name: 'Repository', exact: true }).click();
            await page.getByRole('menuitem', { name: 'Install draft dependencies' }).click();
        };
        await installDraft();
        const draftProblem = editor.getByRole('alert').filter({ hasText: 'Could not install draft dependencies' });
        await expect(draftProblem).toContainText('./missing-draft-skill');
        await expect(publicationProblem).toBeVisible();
        await expect(olderProblem).toHaveCount(0);
        writeFileSync(draftManifest, JSON.stringify(manifest));
        await installDraft();
        await expect(page.getByText('Draft dependencies installed from apm.yml.', { exact: true })).toBeVisible();
        await expect(draftProblem).toHaveCount(0);
        await expect(publicationProblem).toBeVisible();
        const prepare = editor.getByRole('button', { name: `Prepare dependencies for ${name} v1.2.6` });
        await prepare.click();
        await expect(prepare).toBeEnabled({ timeout: 30000 });
        await expect(publicationProblem).toContainText('v1.0.0');

        git(scratch, 'clone', '--quiet', '--no-hardlinks', skill, managed);
        git(managed, 'remote', 'set-url', 'origin', remote);
        await prepare.click();
        const cached = editor.getByRole('status').filter({ hasText: /^Cached$/ });
        await expect(cached).toBeVisible({ timeout: 30000 });
        const gitStatus = editor.getByText('No Git remote', { exact: true });
        await expect(gitStatus).toBeVisible();
        const statusPositions = await Promise.all([gitStatus, latest, cached].map(status => status.boundingBox()));
        expect(statusPositions.map(position => position?.y)).toEqual(Array(3).fill(statusPositions[0]?.y));
        await cached.hover();
        await expect(page.getByRole('tooltip')).toContainText(`${name} v1.2.6 is prepared in the resource manager`);
        await latest.focus();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Latest publication' })).toBeVisible();
        expect(await latest.getAttribute('title')).toBeNull();
        const bundle = await (await request.get(packageUrl)).json();
        expect(bundle.commit).toBe(sha);
        expect(bundle.files['deployment/apm.lock.yaml']).toBe(readFileSync(join(author, 'apm.lock.yaml'), 'base64'));
        expect(bundle.files[`deployment/.agents/skills/${dep}/SKILL.md`]).toBe(readFileSync(join(skill, 'SKILL.md'), 'base64'));

        // Evict only this prepared package so the manager runs another frozen install.
        const cacheKey = createHash('sha256').update(`${bundle.format}:${agent.id}:${sha}`).digest('hex');
        rmSync(join(workerStatePath(rootPath), 'agentic-cache', `${cacheKey}.json`));
        const rebuilt = await request.get(packageUrl);
        expect(rebuilt.ok(), await rebuilt.text()).toBeTruthy();
        expect(await rebuilt.json()).toEqual(bundle);
        const catalogue = await (await request.get(`${endpoint}/${agent.id}/versions`)).json();
        expect(catalogue.versions[1].packageProblem).toBeUndefined();
        expect(catalogue.versions[1].packageCached).toBe(true);
        await selectVersion('Published v1.2.5', olderCommit);
        await expect(olderProblem).toHaveCount(0);
        await selectVersion('Draft');
        await expect(cached).toBeVisible();
        expect(git(project, 'diff', '--name-only')).toContain('apm.yml');

        await page.setViewportSize({ width: 390, height: 800 });
        for (const theme of ['light', 'dark']) {
            await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
            await expect(cached).toBeInViewport();
            await expect(latest).toBeInViewport();
            await expect(gitStatus).toBeInViewport();
            expect(await cached.evaluate(element => {
                const row = element.parentElement!;
                return row.scrollWidth <= row.clientWidth;
            })).toBe(true);
        }
        await expect(page.getByTestId('central-panel-package-editor-close')).toBeInViewport();

        // The local clone is the only source for this exact tag, also for a draft snapshot.
        for (const file of ['apm.yml', 'apm.lock.yaml']) copyFileSync(join(author, file), join(project, file));
        const draft = await request.post(`${endpoint}/${agent.id}/packages/draft`);
        expect(draft.ok(), await draft.text()).toBeTruthy();
        const snapshot = await draft.json();
        expect(snapshot.package.draftId).toBe(snapshot.agent.draftId);
        expect(snapshot.package.files[`deployment/.agents/skills/${dep}/SKILL.md`]).toBe(bundle.files[`deployment/.agents/skills/${dep}/SKILL.md`]);
    } finally {
        await removeTestAgent(request, agent.id);
        rmSync(managed, { recursive: true, force: true });
        rmSync(scratch, { recursive: true, force: true });
    }
});
