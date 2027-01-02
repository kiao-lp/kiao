import { expect, test as base, workerApi, type Page } from '../harness';
import { publishTestAgent, removeTestAgent } from '../conversationAgents';

const test = base.extend<{ managed: { connection: string; agentIds: string[] } }>({
    managed: async ({ request }, use) => {
        const connection = 'jira-' + crypto.randomUUID();
        const agentIds: string[] = [];
        await use({ connection, agentIds });

        // Fixture teardown has its own time budget, even when a page action times out.
        try {
            const credentials = workerApi() + '/credentials';
            const local = await request.get(credentials + '?local=true');
            expect(local.ok()).toBeTruthy();
            const id = 'HTTP_BROKER.' + connection;
            const entries: { id: string; hasSecret: boolean }[] = (await local.json()).entries;
            if (entries.find(entry => entry.id === id)?.hasSecret) {
                const revoked = await request.delete(credentials + '/' + id);
                expect(revoked.ok()).toBeTruthy();
                expect(await revoked.json()).toMatchObject({ id, hasSecret: false });
            }
        } finally {
            for (const id of agentIds) await removeTestAgent(request, id);
        }
    },
});

const jiraTitle = 'Jira · Managed access';

async function newJiraForm(page: Page, first: string) {
    // Revocation keeps the binding. Any named Jira connection replaces the setup card.
    if (await page.getByRole('region', { name: /^Jira · Managed access · / }).count()) {
        await page.getByRole('button', { name: 'Add credential' }).click();
        const composer = page.getByRole('group', { name: 'Add credential' });
        await composer.getByRole('combobox', { name: 'Key type' }).click();
        await page.getByRole('option', { name: jiraTitle, exact: true }).click();
        return { jira: composer.getByRole('region'), name: composer.getByLabel('Key name') };
    }

    const jira = page.getByRole('region', { name: jiraTitle, exact: true });
    await expect(jira).toHaveCount(1);
    await expect(jira).toContainText('Not configured');
    await expect(jira).not.toContainText(first);
    const toggle = jira.getByRole('button', { name: jiraTitle });
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const name = jira.getByLabel('Connection name');
    await name.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Connection name' })).toHaveText(/execution profile\. \*$/);
    return { jira, name };
}

test('discovers published HTTP integrations and keeps named credentials private across reloads', async ({ page, request, managed }) => {
    test.setTimeout(120_000);
    const { connection, agentIds } = managed;
    const credentialId = 'HTTP_BROKER.' + connection;
    const api = workerApi();
    const token = 'managed-credential-fixture';
    const first = 'Managed ' + crypto.randomUUID();
    const second = 'Other ' + crypto.randomUUID();
    await test.step('Publish two agents declaring Jira', async () => {
        const endpoint = api + '/agentic-resources-api/agents';
        const created = await request.post(endpoint, { data: { name: first, harnesses: ['codex'], instructions: 'private-agent-instructions' } });
        expect(created.ok(), await created.text()).toBe(true);
        const { id } = await created.json();
        agentIds.push(id);
        for (const skill of ['managed-jira', 'managed-asana']) {
            const linked = await request.put(`${endpoint}/${id}/skills/${skill}`);
            expect(linked.ok(), await linked.text()).toBe(true);
        }
        const publication = await request.post(`${endpoint}/${id}/publish`, { data: {} });
        expect(publication.ok(), await publication.text()).toBe(true);
        agentIds.push((await publishTestAgent(request, { name: second, harness: 'claude' }, 'managed-jira')).id);
    });

    const title = jiraTitle + ' · ' + connection;
    const entry = page.getByRole('region', { name: title, exact: true });
    await test.step('Save a new Jira connection at 480 × 720', async () => {
        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        const asana = page.getByRole('region', { name: 'Asana · Managed access', exact: true });
        await expect(asana).toHaveCount(1, { timeout: 30_000 });
        await asana.getByRole('button', { name: 'Asana · Managed access' }).click();
        await expect(asana.getByLabel('Bearer token')).toHaveAttribute('type', 'password');
        await expect(asana.getByLabel('Account')).toHaveCount(0);
        await expect(asana).toContainText(first);
        await expect(asana).not.toContainText(second);
        const { jira, name } = await newJiraForm(page, first);
        const agents = jira.getByRole('list', { name: 'Agents declaring Jira' });
        await expect(agents.getByRole('listitem')).toHaveText(['Agent · ' + first, 'Agent · ' + second]);
        await expect(jira).toContainText('Read issues.');
        await expect(jira).toContainText('A dependency indicates a possible need.');
        await expect(jira).toContainText('a separate grant in the execution profile');
        await expect(jira).not.toContainText('private-agent-instructions');
        await expect(jira).toContainText('atlassian-jira · jiraBasic · basic');
        await expect(jira.locator('[title]')).toHaveCount(0);
        await expect(name).toHaveValue('');
        await expect(jira.getByLabel('Site URL')).toHaveValue('');
        await expect(jira.getByLabel('Account')).toHaveValue('');
        const secret = jira.getByLabel('API token');
        await expect(secret).toHaveValue('');
        await name.fill(connection);
        await jira.getByLabel('Site URL').fill('http://example.com');
        await jira.getByLabel('Account').fill('reader@example.com');
        await secret.fill(token);
        await expect(secret).toHaveAttribute('type', 'password');
        const save = jira.getByRole('button', { name: 'Save', exact: true });
        await save.click();
        await expect(jira.getByLabel('Site URL')).toHaveAccessibleDescription(/HTTPS/);
        await jira.getByLabel('Site URL').fill('https://example.com');
        await page.setViewportSize({ width: 480, height: 720 });
        await expect(name).toHaveValue(connection);
        await expect(agents).toBeVisible();
        expect(await agents.evaluate(el => el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).fontSize) >= 14)).toBeTruthy();
        await expect(page.getByRole('button', { name: 'Add credential' })).toBeInViewport();
        await expect(page.getByRole('button', { name: 'Refresh connections' })).toBeInViewport();
        expect(await jira.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
        const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/credentials/'));
        await save.click();
        const saved = await response;
        expect(saved.ok()).toBeTruthy();
        expect(await saved.json()).toMatchObject({ id: credentialId, hasSecret: true });
        expect(await saved.text()).not.toContain(token);
        await expect(entry).toContainText('Configured');
        await expect(entry.getByLabel('API token')).toHaveValue('');
    });

    await test.step('Reload the store and refresh the declaring agents', async () => {
        await page.reload();
        await expect(page.getByRole('dialog', { name: 'Credential Store', exact: true })).toBeVisible();
        await entry.getByRole('button', { name: title, exact: true }).click();
        await expect(entry.getByLabel('Site URL')).toHaveValue('https://example.com');
        await expect(entry.getByLabel('Site URL')).toHaveAttribute('readonly');
        await expect(entry.getByLabel('Account')).toHaveValue('reader@example.com');
        await expect(entry.getByLabel('API token')).toHaveValue('');
        await expect(entry.getByLabel('API token')).toHaveAccessibleDescription('Value saved');
        await expect(entry.getByRole('button', { name: 'Show entered value' })).toBeHidden();
        await expect(entry.getByRole('checkbox')).toHaveCount(0);
        await expect(page.getByRole('region', { name: jiraTitle, exact: true })).toHaveCount(0);
        await expect(entry.getByRole('list', { name: 'Agents declaring Jira' }).getByRole('listitem')).toHaveCount(2);
        await removeTestAgent(request, agentIds[1]);
        agentIds.pop();
        await page.getByRole('button', { name: 'Refresh connections' }).press('Enter');
        await expect(entry.getByRole('list', { name: 'Agents declaring Jira' }).getByRole('listitem')).toHaveText(['Agent · ' + first]);
        await expect(entry).not.toContainText(second);
        await expect(entry.getByLabel('API token')).toHaveValue('');
        const catalog = await request.get(api + '/credentials');
        expect(catalog.ok()).toBeTruthy();
        const listing = await catalog.text();
        expect(listing).not.toContain(token);
        expect(listing).not.toContain('private-agent-instructions');
    });

    await test.step('Revoke the named connection from its card menu', async () => {
        // The context menu closes on scroll. Finish bringing the button into view before clicking.
        const more = entry.getByRole('button', { name: 'More actions', exact: true });
        await more.scrollIntoViewIfNeeded();
        await expect(more).toBeInViewport({ ratio: 1 });
        await more.click();
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        const revoke = page.getByRole('menuitem', { name: 'Revoke connection', exact: true });
        await expect(revoke).toBeInViewport({ ratio: 1 });
        await revoke.click({ timeout: 10_000 });
        const confirmation = page.getByRole('dialog', { name: `Revoke access through ${connection}?`, exact: true });
        await expect(confirmation).toBeVisible();
        const [revoked] = await Promise.all([
            page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/credentials/' + credentialId)),
            confirmation.getByRole('button', { name: 'Revoke', exact: true }).click(),
        ]);
        expect(revoked.ok()).toBeTruthy();
        expect(await revoked.json()).toMatchObject({ id: credentialId, hasSecret: false });
        await expect(entry).toContainText('Not configured');
    });
});
