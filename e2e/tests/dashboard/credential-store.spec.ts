import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, workerApi } from '../harness';

test('repairs Hybridflow credentials from Tools while the services are offline', async ({ page, request }) => {
    const api = workerApi();
    const catalog = await (await request.get(`${api}/credentials`)).json();
    const original = catalog.entries.find((entry: { id: string }) => entry.id === 'KIAO_WORKER_HYBRIDFLOW');
    for (const entry of [...catalog.entries, ...catalog.templates]) {
        if (!entry.id.startsWith('PROJECT.')) expect(entry.description, entry.id).toMatch(/\S/);
    }
    const path = `${api}/credentials/KIAO_WORKER_HYBRIDFLOW`;
    const fixtureToken = 'credential-panel-test-token';
    const upstream = createServer((req, res) => {
        if (req.url === '/boards' && req.headers.authorization === `Bearer ${fixtureToken}`) {
            res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"boards":[]}');
        } else {
            res.writeHead(401).end();
        }
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    try {
        expect((await request.put(path, { data: { url: 'http://127.0.0.1:1', secret: 'wrong' } })).ok()).toBeTruthy();
        await page.route('**/api/agentic/**', route => route.fulfill({ status: 503 }));
        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        await expect(page.getByRole('button', { name: 'Refresh connections' })).toBeEnabled();
        const entry = page.getByRole('region', { name: 'Hybridflow Credentials' });
        const summary = entry.getByRole('button', { name: 'Hybridflow Credentials', exact: true });
        const status = entry.getByText('Untested', { exact: true });
        const testHint = page.getByRole('tooltip').filter({ hasText: 'Choose Test connection' });
        await summary.hover();
        await expect(entry.getByRole('group', { name: 'Access request' })).toHaveCount(0);
        await expect(entry).not.toContainText(original.description);
        await expect(testHint).toBeHidden();
        await status.hover();
        await expect(testHint).toBeVisible();
        await page.mouse.move(0, 0);
        await expect(testHint).toBeHidden();
        await status.focus();
        await expect(testHint).toBeVisible();
        await expect(summary).toHaveAttribute('aria-expanded', 'false');
        await expect(entry.getByLabel('URL', { exact: true })).toBeHidden();
        expect((await request.put(path, { data: { allowSystemScripts: true } })).status()).toBe(400);
        await summary.press('Shift+F10');
        await page.getByRole('menuitem', { name: 'Test connection' }).click();
        await expect(entry.getByText(/could not reach the service/i)).toBeVisible();
        await expect(summary).toHaveAttribute('aria-expanded', 'true');
        await expect(entry.getByRole('list', { name: 'Requesters' })).toContainText('KIAO worker');
        await expect(entry.getByText(original.description, { exact: true })).toBeVisible();
        await expect(entry.getByLabel('Allow Hybridflow scripts to read this value')).toHaveCount(0);
        const token = entry.getByLabel('Token', { exact: true });
        const reveal = entry.getByRole('button', { name: 'Show entered value' });
        await expect(entry.locator('label').filter({ hasText: /^Token$/ })).toBeVisible();
        await expect(token).toHaveValue('');
        await expect(token).toHaveAttribute('placeholder', 'Enter a replacement');
        await expect(token).toHaveAccessibleDescription('Value saved');
        await expect(reveal).toBeHidden();
        await entry.getByLabel('URL', { exact: true }).fill(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
        await token.fill(fixtureToken);
        await reveal.click();
        await expect(token).toHaveAttribute('type', 'text');
        await entry.getByRole('button', { name: 'Hide entered value' }).click();
        await expect(token).toHaveAttribute('type', 'password');
        await reveal.click();
        await entry.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(token).toHaveValue('');
        await token.fill('another-draft');
        await expect(token).toHaveAttribute('type', 'password');
        await token.clear();
        await entry.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Test connection' }).click();
        await expect(entry.getByText('Tested successfully')).toBeVisible();
        const proxied = await request.get(new URL('/api/hybridflow/boards', page.url()).href);
        expect(proxied.status()).toBe(200);
        const listing = await (await request.get(`${api}/credentials`)).text();
        expect(listing).not.toContain(fixtureToken);
        expect(JSON.parse(listing).entries.find((item: {id: string}) => item.id === original.id).tested).toBe(true);
        await summary.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Clear saved values' }).click();
        const confirmation = page.getByRole('dialog', { name: /Clear the saved values for Hybridflow/ });
        await confirmation.getByRole('button', { name: 'Cancel' }).click();
        await expect(entry.getByText('Tested successfully')).toBeVisible();
        await entry.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Clear saved values' }).click();
        await confirmation.getByRole('button', { name: 'Clear', exact: true }).click();
        await expect(entry.getByText('Not configured', { exact: true })).toBeVisible();
        await expect(token).toHaveValue('');
        await expect(token).not.toHaveAttribute('placeholder', 'Enter a replacement');
        await expect(entry.getByText('Value saved', { exact: true })).toBeHidden();
        await expect(reveal).toBeHidden();
    } finally {
        if (original.url) await request.put(path, { data: { url: original.url, secret: process.env.E2E_HYBRIDFLOW_TOKEN || '' } });
        else await request.delete(path);
        await new Promise<void>(resolve => upstream.close(() => resolve()));
    }
});

test('configures a named Git SSH key and grants push separately', async ({ page, request }) => {
    const dir = mkdtempSync(join(tmpdir(), 'kiao-git-panel-'));
    const id = 'GIT_SSH.panel-test';
    const api = workerApi();
    try {
        const key = join(dir, 'identity');
        execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'panel-test', '-f', key]);
        const secret = readFileSync(key, 'utf8');
        const publicKey = readFileSync(key + '.pub', 'utf8').trim();
        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        await page.getByRole('button', { name: 'Add credential' }).click();
        await page.getByRole('combobox', { name: 'Key type' }).click();
        await page.getByRole('option', { name: 'Git SSH key', exact: true }).click();
        await page.getByLabel('Key name').fill('panel-test');
        const entry = page.getByRole('region', { name: 'Git SSH key · panel-test' });
        const url = entry.getByLabel('Repository SSH URL');
        const hostKey = entry.getByLabel('SSH server public key');
        const push = entry.getByLabel('Allow delegated Git push with this key');
        const save = entry.getByRole('button', { name: 'Save' });
        await expect(push).not.toBeChecked();
        await expect(hostKey).not.toHaveAttribute('required');
        await push.check();
        await expect(hostKey).toHaveAttribute('required');
        await expect(url).toHaveAttribute('required');
        await hostKey.hover();
        const hint = page.getByRole('tooltip').filter({ hasText: 'SSH server public key' });
        await expect(hint).toHaveText(/Omit the hostname\. \*$/);
        await expect(hint.locator('strong').first()).toHaveText('SSH server public key');
        expect(await hint.evaluate(e => getComputedStyle(e.querySelector('strong')!).color === getComputedStyle(e).color)).toBe(true);
        await expect(hostKey.locator('xpath=ancestor-or-self::*[@title]')).toHaveCount(0);
        await url.fill('ssh://git@git.example.com:team/project.git');
        await hostKey.fill(publicKey);
        await entry.getByLabel('Private key').fill(secret);
        await save.click();
        await expect(entry.getByRole('alert')).toContainText('ssh://git@example.com/team/repo.git');
        await expect(url).toHaveAccessibleDescription(/ssh:\/\/git@example.com\/team\/repo.git/);

        await url.fill('git@git.example.com:team/project.git');
        await hostKey.fill(`git.example.com ${publicKey}\ngit.example.com ${publicKey}`);
        await save.click();
        await expect(entry.getByRole('alert')).toContainText('Omit the hostname.');
        await expect(hostKey).toHaveAccessibleDescription(/Omit the hostname/);

        await hostKey.fill(publicKey);
        await push.uncheck();
        await save.click();
        await expect(entry.getByLabel('Private key')).toHaveValue('');
        await expect(entry.getByLabel('Private key')).toHaveAccessibleDescription('Value saved');
        await expect(entry.getByLabel('SSH server public key')).toHaveValue(publicKey);
        await expect(entry.getByLabel('Allow Hybridflow scripts to read this value')).toHaveCount(0);

        for (const enabled of [true, false]) {
            await push.setChecked(enabled);
            const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/credentials/' + id));
            await save.click();
            expect((await saved).ok()).toBe(true);
            const catalog = await (await request.get(api + '/credentials')).text();
            expect(catalog.includes(secret.trim().split('\n')[1])).toBe(false);
            expect(JSON.parse(catalog).entries.find((e: { id: string }) => e.id === id)).toMatchObject({
                url: 'git@git.example.com:team/project.git', hostKey: publicKey, hasSecret: true, allowGitPush: enabled,
            });
        }
    } finally {
        await request.delete(api + '/credentials/' + id);
        rmSync(dir, { recursive: true, force: true });
    }
});

test('keeps credential drafts through collapse, resize and catalog retries', async ({ page }) => {
    let state: 'offline' | 'empty' | 'ready' = 'offline';
    await page.route('**/credentials', route => {
        if (state === 'offline') return route.fulfill({ status: 503, body: 'Catalog unavailable' });
        const entries = state === 'empty' ? [] : [
            { id: 'PROJECT.REPORT_TOKEN', name: 'Report token', demand: 'declared', requesters: [{ kind: 'project', name: 'Reports' }], fields: [{ name: 'secret', label: 'Value' }],
                allowSystemScripts: false, hasSecret: true, tested: false, scope: 'local' },
            { id: 'SERVICE', name: 'Launch connection', fields: [{ name: 'url', label: 'URL' }, { name: 'secret', label: 'Token' }],
                readOnly: true, hasSecret: true, tested: false,
                url: 'https://example.test' },
        ];
        return route.fulfill({ json: { entries, templates: [], procedures: {} } });
    });
    await page.goto('welcome.md');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
    const panel = page.getByRole('dialog', { name: 'Credential Store', exact: true });
    await expect(panel.getByRole('alert')).toBeVisible();
    state = 'empty';
    await panel.getByRole('button', { name: 'Retry' }).click();
    await expect(panel.getByText('No credentials required')).toBeVisible();
    state = 'ready';
    await page.evaluate(() => window.dispatchEvent(new Event('kiao:toolbox-changed')));
    const entry = panel.getByRole('region', { name: 'Report token' });
    const summary = entry.getByRole('button', { name: 'Report token' });
    await summary.press('Enter');
    const grant = entry.getByRole('checkbox', { name: 'Allow Hybridflow scripts to read this value' });
    const value = entry.getByLabel('Value', { exact: true });
    await expect(value).not.toHaveAttribute('required');
    await grant.check();
    await expect(value).toHaveAttribute('required');
    await value.fill('draft-fixture');
    await summary.press('Space');
    await expect(value).toBeHidden();
    await page.setViewportSize({ width: 480, height: 720 });
    await summary.press('Enter');
    await expect(value).toHaveValue('draft-fixture');
    state = 'offline';
    await page.evaluate(() => window.dispatchEvent(new Event('kiao:toolbox-changed')));
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(entry).toContainText('Usage unknown');
    await expect(entry).not.toContainText('Project Reports');
    await expect(value).toHaveValue('draft-fixture');
    state = 'ready';
    await panel.getByRole('button', { name: 'Retry' }).click();
    await expect(panel.getByRole('alert')).toBeHidden();
    await expect(grant).toBeChecked();
    await expect(entry).toContainText('Project Reports');
    await expect(value).toHaveValue('draft-fixture');
    const locked = panel.getByRole('region', { name: 'Launch connection' });
    await locked.getByRole('button', { name: 'Launch connection' }).click();
    await expect(locked.getByText('Set at launch')).toBeVisible();
    await expect(locked.getByText('URL', { exact: true })).toBeVisible();
    await expect(locked.getByText('https://example.test')).toBeVisible();
    await expect(locked.getByText('Provided at launch')).toBeVisible();
    await expect(locked.getByRole('textbox')).toHaveCount(0);
    await expect(panel.getByRole('heading')).toHaveCount(0);
    await expect(entry.locator('[title]')).toHaveCount(0);
    const body = panel.locator('.cms-stack-body');
    expect(await body.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('saves an Asana PAT and shows the account returned by the connection test', async ({ page }) => {
    const pat = '1/fixture:asana-token';
    const url = 'https://app.asana.com';
    const setup = {
        id: 'HTTP_BROKER.asana:bearer:bearer:',
        name: 'Asana · Managed access',
        connection: { type: 'asana', mode: 'bearer', authScheme: 'bearer' },
        fields: [
            { name: 'connectionName', label: 'Connection name' },
            { name: 'url', label: 'Site URL', readOnly: true },
            { name: 'secret', label: 'Personal access token', pattern: '^[!-~]+$' },
        ],
        test: 'asana-account', url, tested: false, hasSecret: false,
    };
    const saved = {
        ...setup, id: 'HTTP_BROKER.asana-read', name: 'Asana · Managed access · asana-read',
        connection: { ...setup.connection, name: 'asana-read' },
        fields: setup.fields.slice(1), hasSecret: true,
    };
    const tested = { ...saved, tested: true, verifiedAccount: 'Asana Tester' };
    let entry = setup;
    await page.route(url => url.pathname.endsWith('/credentials'), route =>
        route.fulfill({ json: { entries: [entry], templates: [], procedures: {} } }));
    await page.route(url => url.pathname.includes('/credentials/HTTP_BROKER.'), async route => {
        if (route.request().method() === 'PUT') {
            expect(route.request().postDataJSON()).toMatchObject({ url, secret: pat });
            entry = saved;
        } else {
            expect(route.request().method()).toBe('POST');
            expect(route.request().url()).toContain('/HTTP_BROKER.asana-read/test');
            entry = tested;
        }
        await route.fulfill({ json: entry });
    });
    await page.setViewportSize({ width: 440, height: 750 });
    await page.goto('welcome.md');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
    const panel = page.getByRole('dialog', { name: 'Credential Store', exact: true });
    const setupCard = panel.getByRole('region', { name: setup.name, exact: true });
    await setupCard.getByRole('button', { name: setup.name }).press('Enter');
    await expect(setupCard.getByRole('link', { name: 'Create a token in Asana' })).toHaveAttribute('href', url + '/0/my-apps');
    await setupCard.getByLabel('Connection name').fill('asana-read');
    await setupCard.getByLabel('Personal access token').fill(pat);
    await setupCard.getByRole('button', { name: 'Save' }).click();
    const card = panel.getByRole('region', { name: saved.name, exact: true });
    await expect(card.getByLabel('Personal access token')).toHaveValue('');
    await expect(card.getByLabel('Personal access token')).toHaveAccessibleDescription('Value saved');
    await card.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Test connection' }).click();
    await expect(card.getByRole('status')).toHaveText('Verified account Asana Tester');
    await expect(card.getByText('Tested successfully')).toBeVisible();
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test('prepares fixed credentials and follows the last card or channel across refreshes', async ({ page, request }) => {
    const api = workerApi();
    const credentials = api + '/credentials';
    const profiles = api + '/hybridflow-runner/container-profiles';
    const service = credentials + '/KIAO_WORKER_HYBRIDFLOW';
    const bb = 'ATLASSIAN_BITBUCKET';
    const codex = 'CODEX_RESPONSES_KEY';
    const initial = await (await request.get(credentials)).json();
    const initialIds = initial.entries.map((e: { id: string }) => e.id);
    const original = initial.entries.find((e: { id: string }) => e.id === 'KIAO_WORKER_HYBRIDFLOW');
    test.skip(!!process.env.KIAO_TEST_CONTAINER_EXEC || !!original.url, 'Requires a stack without predefined profiles or boards');
    for (const id of [bb, codex, 'ATLASSIAN_CONFLUENCE', 'GIT_SSH.default']) expect(initialIds).not.toContain(id);
    expect(initial.available.map((e: { id: string }) => e.id).sort()).toEqual([bb, codex]);

    let card = '';
    const boards = createServer((req, res) => {
        const url = new URL(req.url!, 'http://localhost');
        if (card === 'offline') return res.writeHead(503).end();
        const matched = url.pathname === '/search' && url.searchParams.get('kind') === 'card' && url.searchParams.get('type') === card;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ hits: matched ? [{ type: card }] : [] }));
    });
    await new Promise<void>(resolve => boards.listen(0, '127.0.0.1', resolve));
    const revisions = new Map<string, string>();
    async function add(transport: string, credential: string) {
        const id = 'catalog-' + transport;
        const channel = transport === 'bitbucket-status'
            ? { destination: 'https://api.bitbucket.org', resource: '/2.0/repositories/team/project/pullrequests/42', operation: 'GET' }
            : { destination: 'https://api.openai.com', resource: '/v1/responses', operation: 'POST' };
        const response = await request.post(profiles, { data: { id, image: 'sha256:' + 'a'.repeat(64),
            channels: [{ transport, credential, ...channel }] } });
        expect(response.ok(), await response.text()).toBeTruthy();
        revisions.set(id, (await response.json()).revision);
    }
    async function removeProfiles() {
        for (const [id, revision] of revisions) {
            expect((await request.delete(profiles + '/' + id, { headers: { 'If-Match': JSON.stringify(revision) } })).ok()).toBeTruthy();
            revisions.delete(id);
        }
    }
    const refresh = async () => {
        const button = page.getByRole('button', { name: 'Refresh connections' });
        await button.click();
        await expect(button).toBeEnabled();
    };
    const bitbucket = page.getByRole('region', { name: 'Atlassian · Bitbucket', exact: true });
    const responses = page.getByRole('region', { name: 'Container Codex · OpenAI project API key', exact: true });
    try {
        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        const panel = page.getByRole('dialog', { name: 'Credential Store', exact: true });
        await expect(page.getByRole('button', { name: 'Refresh connections' })).toBeEnabled();
        await expect(panel.getByText(/Atlassian|Container Codex|Git SSH key · default/)).toHaveCount(0);
        await page.setViewportSize({ width: 480, height: 720 });
        const addButton = page.getByRole('button', { name: 'Add credential' });
        await addButton.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Add credential' })).toBeVisible();
        await addButton.press('Enter');
        const composer = panel.getByRole('group', { name: 'Add credential' });
        await composer.getByRole('combobox').click();
        await page.getByRole('option', { name: 'Container Codex · OpenAI project API key' }).click();
        await expect(composer.getByLabel('Key name')).toHaveCount(0);
        const secret = composer.getByLabel('Project API key', { exact: true });
        await expect(secret).toHaveAttribute('required');
        await secret.fill('container-project-fixture');
        await add('codex-responses', codex);
        await refresh();
        await expect(responses).toHaveCount(1);
        await expect(secret).toHaveValue('container-project-fixture');
        await removeProfiles();
        await refresh();
        await expect(secret).toHaveValue('container-project-fixture');
        await composer.getByRole('button', { name: 'Save' }).click();
        await expect(responses).toContainText('No current request');
        await expect(responses.getByLabel('Project API key', { exact: true })).toHaveValue('');
        await add('codex-responses', codex);
        await refresh();
        await expect(responses).toContainText('Configured');
        await expect(responses).toContainText('Execution profile · catalog-codex-responses');
        await expect(responses).toContainText('OpenAI Responses API');
        await expect(responses).not.toContainText('No current request');
        await expect(bitbucket).toHaveCount(0);
        await removeProfiles();
        await refresh();
        await expect(responses).toContainText('No current request');
        await expect(responses).not.toContainText('catalog-codex-responses');
        await expect(responses.getByRole('group', { name: 'Access request' })).toContainText('No current request was found');

        expect((await request.put(service, { data: { url: 'http://127.0.0.1:' + (boards.address() as AddressInfo).port, secret: 'board-fixture' } })).ok()).toBeTruthy();
        for (const kind of ['bitbucket-pr-status', 'bitbucket-commit-status']) {
            card = kind;
            await refresh();
            await expect(bitbucket).toContainText('Not configured');
            card = '';
            await refresh();
            await expect(bitbucket).toHaveCount(0);
        }
        await add('bitbucket-status', bb);
        await refresh();
        await expect(bitbucket).toContainText('Not configured');
        card = 'bitbucket-pr-status';
        await refresh();
        const toggle = bitbucket.getByRole('button', { name: 'Atlassian · Bitbucket' });
        await toggle.press('Space');
        await expect(bitbucket).toContainText('Execution profile · catalog-bitbucket-status');
        await expect(bitbucket).toContainText('Hybridflow cards · Bitbucket pull request status');
        await expect(bitbucket).not.toContainText('/team/project/pullrequests');
        await removeProfiles();
        await refresh();
        await expect(bitbucket).toContainText('Not configured');
        card = 'offline';
        await refresh();
        await expect(bitbucket).toContainText('Usage unknown');
        await expect(panel.getByRole('alert')).toContainText('Could not check Bitbucket cards');
        await expect(bitbucket.getByRole('group', { name: 'Access request' })).toContainText('Could not check Bitbucket cards');
        await expect(bitbucket).not.toContainText('catalog-bitbucket-status');
        await expect(bitbucket).not.toContainText('Hybridflow cards');
        await bitbucket.getByLabel('Token', { exact: true }).fill('bitbucket-native-fixture');
        await bitbucket.getByRole('button', { name: 'Save' }).click();
        await expect(bitbucket.getByLabel('Token', { exact: true })).toHaveAccessibleDescription('Value saved');
        card = '';
        await refresh();
        await expect(bitbucket).toContainText('No current request');
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect(bitbucket.locator('[title]')).toHaveCount(0);
        expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBeTruthy();
        const listing = await (await request.get(credentials)).text();
        expect(listing).not.toMatch(/container-project-fixture|bitbucket-native-fixture/);
    } finally {
        await removeProfiles();
        for (const id of [bb, codex]) await request.delete(credentials + '/' + id);
        await request.delete(service);
        await new Promise<void>(resolve => boards.close(() => resolve()));
    }
});

test('identifies project declarations and flags an unspecified purpose before entry', async ({ page, request }) => {
    const file = '.kiao-credentials.json';
    const manifest = { version: 1, projectId: crypto.randomUUID(), credentials: [
        { name: 'REPORT_KEY', scope: 'local', description: 'Publish the weekly report.' },
        { name: 'UNEXPLAINED', scope: 'shared' },
    ] };
    const response = await request.put(workerApi() + '/update?path=' + file, {
        multipart: { file: { name: file, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) } },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    try {
        await page.setViewportSize({ width: 390, height: 750 });
        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        for (const [name, purpose] of [['REPORT_KEY', 'Publish the weekly report.'], ['UNEXPLAINED', 'No purpose was provided.']]) {
            const entry = page.getByRole('region', { name, exact: true });
            const summary = entry.getByRole('button', { name, exact: true });
            await expect(entry).not.toContainText(file);
            await summary.press('Enter');
            const detail = entry.getByRole('group', { name: 'Access request' });
            await expect(detail).toContainText(/Project .+ · \.kiao-credentials\.json/);
            await expect(detail).toContainText(purpose);
            await expect(entry.getByRole('checkbox')).not.toBeChecked();
            await expect(entry.getByLabel('Value', { exact: true })).toHaveValue('');
            expect(await entry.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await summary.press('Space');
            await expect(detail).toHaveCount(0);
        }
    } finally {
        await request.delete(workerApi() + '/delete?path=' + file);
    }
});
