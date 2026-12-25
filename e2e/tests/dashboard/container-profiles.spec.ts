import { expect, test, workerApi, type Page } from '../harness';

const image = 'docker.io/library/alpine@sha256:fd791d74b68913cbb027c6546007b3f0d3bc45125f797758156952bc2d6daf40';

async function openProfiles(page: Page) {
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Execution profiles…', exact: true }).click();
    return page.getByRole('dialog', { name: 'Execution profiles', exact: true });
}

test('manages worker execution profiles from Dashboard', async ({ page, request }) => {
    page.setDefaultTimeout(12_000);
    const id = 'dashboard-profile-' + crypto.randomUUID().slice(0, 8);
    const api = `${workerApi()}/hybridflow-runner/container-profiles`;
    const requestsResponsesKey = async () => {
        const catalog = await (await request.get(`${workerApi()}/credentials?local=true`)).json();
        return catalog.entries.some((item: { id: string, demand: string }) =>
            item.id === 'CODEX_RESPONSES_KEY' && item.demand === 'declared');
    };
    const initiallyRequested = await requestsResponsesKey();
    const entry = async () => {
        const { profiles } = await (await request.get(`${api}?view=details`)).json();
        return profiles.find((item: { profile: { id: string } }) => item.profile.id === id);
    };

    try {
        await page.setViewportSize({ width: 1280, height: 760 });
        const details = /\/hybridflow-runner\/container-profiles\?view=details$/;
        let dockerDiagnostic = { dockerStatus: 'daemon-unavailable', reason: 'The worker cannot reach the Docker socket.' };
        await page.route(/\/toolbox$/, route => route.fulfill({
            json: { components: [{ id: 'docker-engine', state: 'present', ...dockerDiagnostic }] },
            headers: { 'Access-Control-Allow-Origin': '*' },
        }));
        await page.route(details, route => route.fulfill({
            status: 503, body: 'Worker temporarily unavailable', headers: { 'Access-Control-Allow-Origin': '*' },
        }));
        await page.goto('welcome.md');
        let panel = await openProfiles(page);
        const readiness = panel.getByRole('region', { name: 'Docker readiness' });
        await expect(readiness.getByRole('status')).toHaveText('Docker Engine · Daemon unavailable');
        await expect(readiness.getByRole('link', { name: 'Configure Docker access' })).toHaveAttribute('href',
            /kiao-docker\.md%23connect-the-worker-to-docker-engine-on-linux/);
        await expect(panel.getByText('Could not load execution profiles')).toBeVisible();
        await page.unroute(details);
        await panel.getByRole('button', { name: 'Try again' }).click();
        if ((await (await request.get(api)).json()).length === 0) {
            await expect(panel.getByText('No execution profiles')).toBeVisible();
        }
        await page.getByRole('button', { name: 'Add execution profile', exact: true }).click();
        const form = panel.getByRole('form', { name: 'New execution profile' });
        const profileId = form.getByRole('textbox', { name: 'Profile ID' });
        const pinnedImage = form.getByRole('textbox', { name: 'Pinned image' });
        await expect(profileId).toBeFocused();
        await expect(profileId).toHaveAttribute('required');
        await profileId.fill(id);
        dockerDiagnostic = { dockerStatus: 'control-failed', reason: 'Docker cannot bind the execution control directory.' };
        await readiness.getByRole('button', { name: 'Check Docker again' }).click();
        await expect(readiness.getByRole('status')).toHaveText('Docker Engine · Control directory check failed');
        await expect(profileId).toHaveValue(id);
        await pinnedImage.hover();
        const hint = page.getByRole('tooltip').filter({ hasText: 'Pinned image' });
        await expect(hint.locator('strong').first()).toHaveText('Pinned image');
        await expect(hint).toHaveText(/image ID\. \*$/);
        expect(await hint.locator('span[aria-hidden="true"]').evaluate(marker => {
            const [red, green, blue] = getComputedStyle(marker).color.match(/\d+/g)!.map(Number);
            return red > green && red > blue;
        })).toBe(true);
        await expect(pinnedImage.locator('xpath=ancestor-or-self::*[@title]')).toHaveCount(0);
        await pinnedImage.fill('alpine:latest');
        await form.getByRole('button', { name: 'Create profile' }).click();
        await expect(pinnedImage).toHaveAttribute('aria-invalid', 'true');
        await expect(pinnedImage).toHaveAccessibleDescription(/SHA-256/);

        await pinnedImage.fill(image);
        await form.getByRole('button', { name: 'Add mount' }).click();
        const mount = form.getByRole('list', { name: 'Mounts', exact: true }).getByRole('listitem');
        const source = mount.getByRole('textbox', { name: 'DCMS source path' });
        const target = mount.getByRole('textbox', { name: 'Container target' });
        await expect(source).toBeFocused();
        await page.keyboard.type('/');
        await page.keyboard.press('Tab');
        await expect(target).toBeFocused();
        await mount.getByRole('button', { name: '/', exact: true }).click();
        await expect(target).toBeHidden();
        await form.getByRole('button', { name: 'Create profile' }).click();
        await expect(target).toBeFocused();
        await page.keyboard.type('/workspace/nested/project');
        await mount.getByRole('button', { name: '/workspace/nested/project', exact: true }).press('Enter');
        await form.getByRole('button', { name: 'Create profile' }).click();
        await expect(target).toBeFocused();
        await expect(target).toHaveAttribute('aria-invalid', 'true');
        await expect(target).toHaveAccessibleDescription(/Invalid container target.*single directory name.*\/workspace\/project/);
        await expect(source).toHaveValue('/');
        await expect(mount.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Mount access' }) })).toHaveText('Read-only');
        expect(await entry()).toBeUndefined();
        await target.fill('/workspace/project');
        await form.getByRole('textbox', { name: 'Inherit from worker' }).fill('LANG, LC_ALL');
        await form.getByRole('textbox', { name: 'Allow from task' }).fill('REPORT_TITLE');
        await form.getByRole('button', { name: 'Add service channel' }).click();
        await form.getByRole('combobox', { name: 'Channel transport' }).click();
        await page.getByRole('option', { name: 'Codex Responses', exact: true }).click();
        await form.getByRole('button', { name: 'Create profile' }).click();

        let summary = panel.getByRole('button', { name: id, exact: true });
        await expect(summary).toHaveAttribute('aria-expanded', 'false');
        expect((await entry()).profile).toMatchObject({ id, image, mounts: [{ source: '/', target: '/workspace/project', access: 'ro' }],
            inheritEnv: ['LANG', 'LC_ALL'], scriptEnv: ['REPORT_TITLE'], channels: [{ transport: 'codex-responses', credential: 'CODEX_RESPONSES_KEY' }] });
        expect(await (await request.get(`${api}?harness=codex`)).json()).toContain(id);
        expect(await requestsResponsesKey()).toBe(true);

        await page.reload();
        panel = await openProfiles(page);
        const card = panel.getByRole('region', { name: id, exact: true });
        summary = card.getByRole('button', { name: id, exact: true });
        await summary.press('Enter');
        await expect(summary).toHaveAttribute('aria-expanded', 'true');
        const timeout = card.getByRole('spinbutton', { name: 'Turn timeout (seconds)' });
        await timeout.fill('90');
        const testProfile = card.getByRole('button', { name: 'Test in terminal' });
        await expect(testProfile).toBeDisabled();
        await page.setViewportSize({ width: 390, height: 750 });
        await expect(timeout).toHaveValue('90');
        const savedMount = card.getByRole('list', { name: 'Mounts', exact: true }).getByRole('listitem');
        const mountSummary = savedMount.getByRole('button', { name: '/workspace/project', exact: true });
        await expect(mountSummary).toHaveAttribute('aria-expanded', 'false');
        await mountSummary.press('Enter');
        await savedMount.getByRole('textbox', { name: 'DCMS source path' }).fill('/works/beta');
        await savedMount.getByRole('textbox', { name: 'Container target' }).fill('/workspace');
        await savedMount.getByRole('combobox', { name: 'Mount access' }).click();
        await page.getByRole('option', { name: 'Read-write', exact: true }).click();
        await card.getByRole('button', { name: 'Save profile' }).click();
        await expect.poll(async () => (await entry()).profile).toMatchObject({ turnTimeoutSeconds: 90, mounts: [
            { source: '/works/beta', target: '/workspace', access: 'rw' },
        ] });
        await expect(testProfile).toBeEnabled();

        const savedChannel = card.getByRole('list', { name: 'Service channels', exact: true }).getByRole('listitem');
        const channelSummary = savedChannel.getByRole('button', { name: /^Codex Responses/ });
        const removeChannel = page.getByRole('menuitem', { name: 'Remove service channel', exact: true });
        await channelSummary.click({ button: 'right' });
        await expect(removeChannel).toBeFocused();
        await expect(page.getByRole('menuitem', { name: 'Delete profile', exact: true })).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(savedChannel.getByRole('button', { name: 'More actions', exact: true })).toBeFocused();
        await channelSummary.press('Shift+F10');
        await removeChannel.click();
        await expect(savedChannel).toHaveCount(0);
        await expect(card.getByRole('button', { name: 'Add service channel', exact: true })).toBeFocused();

        await summary.press('Shift+F10');
        await page.getByRole('menuitem', { name: 'Delete profile', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: `Delete ${id}?` });
        await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(confirm).toBeHidden();
        await expect(card).toBeVisible();
        expect(await requestsResponsesKey()).toBe(true);
        await card.getByRole('button', { name: 'More actions', exact: true }).first().click();
        await page.getByRole('menuitem', { name: 'Delete profile', exact: true }).click();
        await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(card).toHaveCount(0);
        expect(await (await request.get(api)).json()).not.toContain(id);
        expect(await requestsResponsesKey()).toBe(initiallyRequested);
        await panel.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(panel).toHaveCount(0);
    } finally {
        const remaining = await entry();
        if (remaining) await request.delete(`${api}/${id}`, { headers: { 'If-Match': `"${remaining.revision}"` } });
    }
});

test('preserves an isolated agent’s HTTP grants when editing its execution profile', async ({ page, request }) => {
    const id = 'dashboard-http-' + crypto.randomUUID().slice(0, 8);
    const api = `${workerApi()}/hybridflow-runner/container-profiles`;
    const admission = {
        agentHarnesses: ['claude', 'muse', 'pi'],
        httpGrants: [{
            approval: { integration: 'jira', commit: 'a'.repeat(40), contractSha256: 'b'.repeat(64), manifestSha256: 'c'.repeat(64) },
            operationId: 'jira.issue.get', resource: { type: 'issue', key: 'ABC-1' }, connection: 'jira-reader',
        }],
    };
    const entry = async () => {
        const { profiles } = await (await request.get(`${api}?view=details`)).json();
        return profiles.find((item: { profile: { id: string } }) => item.profile.id === id);
    };
    const created = await request.post(api, { data: { id, image, ...admission } });
    expect(created.status()).toBe(201);
    try {
        expect(await (await request.get(`${api}?harness=muse`)).json()).toContain(id);
        expect(await (await request.get(`${api}?harness=codex`)).json()).not.toContain(id);
        await page.goto('welcome.md');
        const panel = await openProfiles(page);
        await panel.getByRole('button', { name: id, exact: true }).press('Enter');
        const card = panel.getByRole('region', { name: id, exact: true });
        await card.getByRole('spinbutton', { name: 'Turn timeout (seconds)' }).fill('90');
        await card.getByRole('button', { name: 'Save profile' }).click();
        await expect.poll(async () => (await entry()).profile).toMatchObject({ turnTimeoutSeconds: 90, ...admission });
    } finally {
        const saved = await entry();
        if (saved) await request.delete(`${api}/${id}`, { headers: { 'If-Match': `"${saved.revision}"` } });
    }
});

test('configures an exact GHCR tag in an execution profile', async ({ page, request }) => {
    page.setDefaultTimeout(12_000);
    const id = 'dashboard-ghcr-' + crypto.randomUUID().slice(0, 8);
    const api = `${workerApi()}/hybridflow-runner/container-profiles`;
    const entry = async () => {
        const { profiles } = await (await request.get(`${api}?view=details`)).json();
        return profiles.find((item: { profile: { id: string } }) => item.profile.id === id);
    };
    await page.goto('welcome.md');
    const panel = await openProfiles(page);
    try {
        await page.getByRole('button', { name: 'Add execution profile', exact: true }).click();
        const form = panel.getByRole('form', { name: 'New execution profile' });
        await page.setViewportSize({ width: 390, height: 750 });
        await form.getByRole('textbox', { name: 'Profile ID' }).fill(id);
        await form.getByRole('textbox', { name: 'Pinned image' }).fill(image);
        await form.getByRole('button', { name: 'Add service channel' }).click();
        const channel = form.getByRole('list', { name: 'Service channels', exact: true }).getByRole('listitem');
        const transport = channel.getByRole('combobox', { name: 'Channel transport' });
        await expect(transport).toBeFocused();
        await transport.click();
        await page.getByRole('option', { name: 'GHCR image push', exact: true }).click();
        await expect(channel.getByRole('textbox', { name: 'Destination' })).toHaveValue('https://ghcr.io');
        const operation = channel.getByRole('combobox', { name: 'Operation' });
        await expect(channel.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Operation' }) })).toHaveText('Push');
        const resource = channel.getByRole('textbox', { name: 'Resource' });
        await expect(resource).toHaveAttribute('required');
        await expect(resource).toHaveAttribute('placeholder', '/owner/image:tag');
        await resource.fill('/example/kiao:latest');
        await resource.press('Tab');
        await expect(operation).toBeFocused();
        await operation.press('Tab');
        const credential = channel.getByRole('textbox', { name: 'Credential reference' });
        await expect(credential).toBeFocused();
        await credential.fill('GHCR_PUBLISH.test');
        await form.getByRole('button', { name: 'Create profile' }).click();
        await expect(panel.getByRole('button', { name: id, exact: true })).toBeVisible();
        expect((await entry()).profile.channels).toEqual([
            { transport: 'ghcr-push', destination: 'https://ghcr.io', operation: 'PUSH', resource: '/example/kiao:latest', credential: 'GHCR_PUBLISH.test' },
        ]);
    } finally {
        const saved = await entry();
        if (saved) await request.delete(`${api}/${id}`, { headers: { 'If-Match': `"${saved.revision}"` } });
    }
});

test('mounts the DCMS root on /workspace and starts a terminal there', async ({ page, request }) => {
    test.skip(process.env.KIAO_TEST_CONTAINER_EXEC !== '1', 'Requires Docker and the pinned Alpine image');
    const id = 'terminal-profile-' + crypto.randomUUID().slice(0, 8);
    const api = `${workerApi()}/hybridflow-runner/container-profiles`;
    const created = await request.post(api, { data: {
        id, image, mounts: [{ source: '/', target: '/workspace', access: 'ro' }],
    } });
    expect(created.ok(), await created.text()).toBe(true);
    const { revision } = await created.json();
    try {
        await page.goto('welcome.md');
        const panel = await openProfiles(page);
        await expect(panel.getByRole('region', { name: 'Docker readiness' }).getByRole('status'))
            .toHaveText('Worker ready to run execution profiles');
        const profile = panel.getByRole('region', { name: id, exact: true });
        await profile.getByRole('button', { name: id, exact: true }).click();
        await profile.getByRole('button', { name: 'Test in terminal' }).click();
        const launch = page.getByRole('dialog', { name: `Test “${id}” in a terminal` });
        const folder = launch.getByRole('textbox', { name: 'Task folder' });
        await expect(folder).toBeFocused();
        await expect(launch.getByText('Leave Task folder empty to start in /workspace.')).toBeVisible();
        await folder.fill('/missing-task-folder');
        await launch.getByRole('button', { name: 'Open terminal' }).click();
        await expect(launch.getByRole('alert')).toContainText('Enter an existing DCMS folder');
        await folder.clear();
        const launched = page.waitForResponse(response => response.url().endsWith(`/${id}/terminals`));
        await folder.press('Enter');
        const opened = await launched;
        expect(opened.status(), await opened.text()).toBe(201);
        expect(opened.request().headers()['if-match']).toBe(`"${revision}"`);
        const terminal = page.getByRole('region', { name: 'Script terminals' });
        await expect(terminal.getByText(`Profile · ${id}`, { exact: true })).toBeVisible();
        await expect(terminal.getByText('Shell open', { exact: true })).toBeVisible();
        const output = terminal.getByRole('region', { name: 'Terminal output' });
        await output.click();
        await page.keyboard.type("test \"$PWD\" = /workspace && test -f welcome.md && ! touch should-stay-read-only 2>/dev/null && printf 'profile-%s\\n' verified");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('profile-verified');
        await page.keyboard.type('exit');
        await page.keyboard.press('Enter');
        await expect(terminal.getByRole('button', { name: 'Open shell', exact: true })).toBeEnabled();
    } finally {
        await request.delete(`${api}/${id}`, { headers: { 'If-Match': `"${revision}"` } });
    }
});
