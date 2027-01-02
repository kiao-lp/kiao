import { test, expect, resetViewState, workerApi } from '../harness';
import { removeTestAgent } from '../conversationAgents';

test.afterEach(resetViewState);

test('edits authored instructions in Overview and opens an agent dependency over its parent', async ({ page, request }) => {
    const endpoint = `${workerApi()}/agentic-resources-api`;
    const ids: string[] = [];
    const create = async (name: string, instructions: string) => {
        const response = await request.post(`${endpoint}/agents`, { data: {
            name: `${name} ${crypto.randomUUID()}`, harnesses: ['codex'], instructions,
        } });
        expect(response.ok(), await response.text()).toBe(true);
        const { id } = await response.json();
        ids.unshift(id);
        const draft = await request.get(`${endpoint}/agents/${id}`);
        expect(draft.ok(), await draft.text()).toBe(true);
        return draft.json();
    };

    try {
        const parent = await create('Editor parent', 'Standing guidance.');
        const child = await create('Included agent', 'Child guidance.');
        const files = `${endpoint}/agentic-resources/${parent.project}/file`;
        const first = '.apm/instructions/example.instructions.md';
        const second = 'instructions/legacy.instructions.md';
        const captured = '.apm/resources/child/.apm/instructions/captured.instructions.md';
        for (const [path, content] of [[first, 'First rule.'], [second, 'Second rule.'], [captured, 'Dependency rule.']]) {
            const response = await request.post(files, { data: { path, content } });
            expect(response.ok(), await response.text()).toBe(true);
        }

        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        await page.getByTestId('agent-card').filter({ hasText: parent.name }).getByTestId('edit-agent').click();
        const editor = page.getByTestId('central-panel-package-editor');
        await expect(editor.getByRole('tab')).toHaveText(['Overview', 'Dependencies', 'Resources', 'Diagnostics']);
        const overview = editor.getByRole('tabpanel', { name: 'Overview' });
        for (const label of ['Agent name', 'Supported harnesses', 'Description', 'Standing instructions']) {
            await expect(overview.locator('label').filter({ hasText: label })).toBeVisible();
        }
        await expect(overview.getByRole('textbox', { name: 'Agent name' })).toHaveValue(parent.name);
        await expect(overview.getByRole('combobox', { name: 'Supported harnesses' })).toBeEnabled();
        await expect(overview.getByRole('textbox', { name: 'Description' })).toBeEmpty();
        await expect(overview.getByRole('textbox', { name: 'Standing instructions' })).toHaveValue('Standing guidance.');
        const center = page.getByTestId('tool-bar-center');
        await center.getByRole('button', { name: 'Panel documentation' }).click();
        await page.getByRole('menuitem', { name: 'Edit and publish packages' }).click();
        const manual = center.getByRole('region', { name: 'User manual' });
        await expect(manual.getByRole('heading', { name: 'Agentic resources' })).toBeVisible();
        await expect(manual.getByText(/New conversations use this version by default/)).toBeVisible();
        await center.getByRole('button', { name: 'Close user manual' }).click();
        await expect(editor.getByRole('textbox', { name: 'Standing instructions' })).toHaveValue('Standing guidance.');
        const instructions = editor.getByRole('region', { name: 'Instructions', exact: true });
        await expect(instructions.getByRole('textbox', { name: first, exact: true })).toHaveValue('First rule.');
        await expect(instructions.getByRole('textbox', { name: second, exact: true })).toHaveValue('Second rule.');
        await expect(instructions.getByRole('textbox', { name: captured, exact: true })).toHaveCount(0);

        const packageId = editor.getByLabel('Package ID');
        await expect(overview.getByLabel('Package ID')).toHaveText(parent.id);
        await page.setViewportSize({ width: 1000, height: 500 });
        await expect(packageId).not.toBeInViewport();
        await packageId.scrollIntoViewIfNeeded();
        await expect(packageId).toBeInViewport();
        await editor.getByRole('tab', { name: 'Resources' }).press('Enter');
        await expect(packageId).toBeHidden();
        await editor.getByRole('tab', { name: 'Overview' }).click();

        await instructions.getByRole('button', { name: 'Add instruction', exact: true }).click();
        const input = instructions.getByRole('textbox', { name: 'Instruction name', exact: true });
        await expect(input).toBeFocused();
        await input.fill('release-review');
        await input.press('Enter');
        const added = '.apm/instructions/release-review.instructions.md';
        const body = instructions.getByRole('textbox', { name: added, exact: true });
        await expect(body).toHaveValue(/description:.*release-review/);
        await body.fill('Check the release notes.');
        await editor.getByRole('textbox', { name: 'Standing instructions' }).fill('Updated standing guidance.');
        await editor.getByRole('tab', { name: 'Dependencies' }).click();
        await expect(editor.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute('aria-selected', 'true');
        await expect(packageId).toBeHidden();
        expect((await (await request.get(files, { params: { path: added } })).json()).content).toBe('Check the release notes.');
        expect((await (await request.get(`${endpoint}/agents/${parent.id}`)).json()).instructions).toBe('Updated standing guidance.');

        const agents = editor.getByRole('region', { name: 'Agents', exact: true });
        const picker = agents.getByRole('combobox', { name: 'Link an agent' });
        await picker.fill(child.name);
        await page.locator('.ant-select-dropdown:visible').getByText(child.name, { exact: true }).click();
        const open = agents.getByRole('button', { name: `Open ${child.name}`, exact: true });
        await open.press('Enter');
        const nested = page.getByRole('dialog', { name: `Edit ${child.name}`, exact: true });
        await expect(nested.getByRole('textbox', { name: 'Standing instructions' })).toHaveValue('Child guidance.');
        await expect(editor).toBeHidden();
        await nested.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(editor.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute('aria-selected', 'true');
        const prepared = await request.post(`${endpoint}/agents/${parent.id}/packages/draft`);
        expect(prepared.ok(), await prepared.text()).toBe(true);
        const { package: deployment } = await prepared.json();
        expect(deployment.files[`deployment/.codex/agents/${child.project}.toml`]).toBeTruthy();
        await agents.getByRole('button', { name: `Unlink ${child.name}`, exact: true }).click();
        await expect(agents.getByText('No agents linked.')).toBeVisible();

        await editor.getByRole('tab', { name: 'Overview' }).click();
        await expect(body).toHaveValue('Check the release notes.');
        await instructions.getByRole('button', { name: `Delete ${added}`, exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'Delete instruction file?', exact: true });
        await expect(confirm).toContainText(added);
        await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(body).toHaveCount(0);
        expect((await request.get(files, { params: { path: added } })).status()).toBe(404);
    } finally {
        for (const id of ids) await removeTestAgent(request, id);
    }
});

test('uses the same file contract for a package and the DCMS store', async ({ request }) => {
    const worker = workerApi();
    const manager = worker + '/agentic-resources-api';
    const folder = 'contract-' + crypto.randomUUID();
    const created = await request.post(manager + '/agents', { data: { name: folder, harnesses: ['codex'] } });
    expect(created.ok(), await created.text()).toBe(true);
    const { id } = await created.json();
    const agent = await (await request.get(manager + '/agents/' + id)).json();
    const pkg = manager + '/agentic-resources/' + agent.project;
    const body = (text: string) => ({ file: { name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from(text) } });
    try {
        const summary = await (await request.get(pkg, { params: { view: 'editor' } })).json();
        expect(summary).toMatchObject({ entryFile: 'apm.yml', hasManifest: true });
        expect(summary).not.toHaveProperty('files');
        expect((await (await request.get(pkg)).json()).files).toContain('apm.yml');
        for (const [base, prefix] of [[worker, folder + '/'], [pkg + '/files', '']]) {
            const path = prefix + 'docs/example.txt';
            const start = await request.put(base + '/update', { params: { path }, multipart: body('original') });
            expect(start.ok(), await start.text()).toBe(true);
            const list = await request.get(base + '/list', { params: { path: prefix + 'docs' } });
            expect(await list.json()).toEqual([expect.objectContaining({ path, isDirectory: false, size: 8 })]);
            const info = await request.get(base + '/info', { params: { path: prefix + 'docs' } });
            expect(await info.json()).toMatchObject({ path: prefix + 'docs', isDirectory: true, childrenCount: 1 });
            expect(await (await request.get(base + '/info', { params: { path: prefix + 'absent' } })).json()).toBeNull();
            const snapshot = await request.get(base + '/getFile', { params: { path, revision: 1 } });
            expect(await snapshot.text()).toBe('original');
            const tag = snapshot.headers().etag;
            expect(tag).toMatch(/^"[a-f0-9]{64}"$/);
            const ranged = await request.get(base + '/getFile', { params: { path }, headers: { Range: 'bytes=1-3' } });
            expect(ranged.status()).toBe(206);
            expect(await ranged.text()).toBe('rig');
            const update = (text: string) => request.put(base + '/update', { params: { path }, headers: { 'If-Match': tag }, multipart: body(text) });
            const saved = await update('current');
            expect(saved.status(), await saved.text()).toBe(204);
            expect(saved.headers().etag).not.toBe(tag);
            expect((await update('stale')).status()).toBe(412);
            expect(await (await request.get(base + '/getFile', { params: { path } })).text()).toBe('current');
        }
        const protectedWrite = await request.put(pkg + '/files/update', { params: { path: 'agent.json' }, multipart: body('{}') });
        expect(protectedWrite.status()).toBe(400);
        const latest = await (await request.get(manager + '/agents/' + id)).json();
        expect(latest.revision).toBe(agent.revision + 2);
    } finally {
        await request.delete(worker + '/delete', { params: { path: folder } });
        await removeTestAgent(request, agent.id);
    }
});

test('browses the package in place, resolves sibling images and keeps a conflicting edit', async ({ page, request }) => {
    const manager = workerApi() + '/agentic-resources-api';
    const name = 'Tree ' + crypto.randomUUID();
    const created = await request.post(manager + '/agents', { data: { name, harnesses: ['codex'] } });
    expect(created.ok(), await created.text()).toBe(true);
    const { id } = await created.json();
    const agent = await (await request.get(manager + '/agents/' + id)).json();
    const base = manager + '/agentic-resources/' + agent.project;
    try {
        for (const [path, content] of [
            ['docs/guide.md', '# Package guide\n\n![Sibling](image.svg)\n\n[Notes](notes.txt)'],
            ['docs/image.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="9"></svg>'],
            ['docs/notes.txt', 'First revision'],
        ]) {
            expect((await request.post(base + '/file', { data: { path, content } })).ok()).toBe(true);
        }
        await page.goto('works');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: /Agentic resources…$/ }).click();
        await page.getByTestId('agent-card').filter({ hasText: name }).getByTestId('edit-agent').click();
        const editor = page.getByTestId('central-panel-package-editor');
        await editor.getByRole('tab', { name: 'Resources' }).click();
        const tree = editor.getByRole('tree', { name: 'File tree' });
        const file = (path: string) => tree.getByRole('treeitem', { name: path, exact: true });
        await expect(file('apm.yml')).toBeVisible();
        await expect(file('apm.yml').getByRole('button')).toHaveCount(0);
        await expect(file('agent.json').getByRole('button')).toHaveCount(0);
        await expect(file('docs/guide.md')).toHaveCount(0);
        await file('docs').press('ArrowRight');
        await file('docs/guide.md').press('Enter');
        const preview = editor.locator('.configured-markdown-container');
        const image = preview.getByRole('img', { name: 'Sibling' });
        await expect(image).toHaveAttribute('src', new RegExp('/agentic-resources/' + agent.project + '/files/getFile'));
        await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(13);
        const treeBox = await tree.boundingBox();
        const editorBox = await preview.boundingBox();
        expect(treeBox!.x + treeBox!.width).toBeLessThanOrEqual(editorBox!.x);
        await preview.getByRole('link', { name: 'Notes' }).click();
        const notes = editor.getByRole('textbox', { name: 'Resource source' });
        await expect(notes).toHaveValue('First revision');
        expect((await request.put(base + '/file', { data: { path: 'docs/notes.txt', content: 'External change' } })).ok()).toBe(true);
        await notes.fill('Unsaved local edit');
        await file('apm.yml').press('Enter');
        await expect(editor.getByRole('alert').filter({ hasText: 'Could not save the resource file' })).toBeVisible();
        await expect(file('docs/notes.txt')).toHaveAttribute('aria-selected', 'true');
        await expect(notes).toHaveValue('Unsaved local edit');
        await editor.getByRole('button', { name: 'Reload file' }).click();
        await expect(notes).toHaveValue('External change');
        await file('apm.yml').press('Enter');
        await expect(file('apm.yml')).toHaveAttribute('aria-selected', 'true');
    } finally {
        await removeTestAgent(request, agent.id);
    }
});
