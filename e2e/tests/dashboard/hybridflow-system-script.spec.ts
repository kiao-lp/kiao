import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('streams a system script into its task terminal, masks credentials and continues in a shell', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    test.setTimeout(100_000);
    page.setDefaultTimeout(12000);

    const boardApi = `${workerApi()}/hybridflow-runner/boards`;
    const suffix = crypto.randomUUID().slice(0, 8);
    const workingFolder = '/works/alpha';
    const created = await request.post(boardApi, { data: { name: `Script ${suffix}`, values: { project: 'annual report', workingFolder } } });
    expect(created.ok(), await created.text()).toBe(true);
    const { board } = await created.json();
    const path = `${boardApi}/${board.slug}`;
    const manifestFile = '.kiao-credentials.json';
    const credentialId = 'PROJECT.REPORT_TOKEN';
    const credential = `${workerApi()}/credentials/${credentialId}`;
    const fixtureToken = 'report-script-credential';

    try {
        const manifest = {
            version: 1, projectId: crypto.randomUUID(),
            credentials: [{ name: 'REPORT_TOKEN', scope: 'local' }],
        };
        const declared = await request.put(`${workerApi()}/update?path=${manifestFile}`, {
            multipart: { file: { name: manifestFile, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) } },
        });
        expect(declared.ok(), await declared.text()).toBe(true);

        await page.goto('welcome.md');
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Credential Store…' }).click();
        const entry = page.getByRole('region', { name: 'REPORT_TOKEN' });
        await entry.getByRole('button', { name: 'REPORT_TOKEN', exact: true }).click();
        await expect(entry.getByText('Local to this project')).toBeVisible();
        await expect(entry.getByText(credentialId)).toBeVisible();
        const scriptAccess = entry.getByLabel('Allow System Scripts to read this value');
        await expect(scriptAccess).not.toBeChecked();
        await entry.getByLabel('Value', { exact: true }).fill(fixtureToken);
        await entry.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(entry.getByText('Configured', { exact: true })).toBeVisible();
        await expect(scriptAccess).not.toBeChecked();
        await scriptAccess.check();
        await entry.getByLabel('Value', { exact: true }).fill(fixtureToken);
        await entry.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(entry.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
        await expect(scriptAccess).toBeChecked();

        const targets = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [
            { title: 'Publish', type: 'human', spot: { x: 320, y: 40 } },
            { title: 'Review', type: 'human', spot: { x: 320, y: 230 } },
        ] } });
        expect(targets.ok(), await targets.text()).toBe(true);
        const { flowNodes: [publish, review] } = await targets.json();
        const view = await request.put(`${workerApi()}/config/dashboard-view-state.json`, { data: {
            version: 1, folders: {}, files: {},
            global: { toolBars: {
                off: [], width: {}, secondCentralArea: false,
                placement: { 'hybridflow-ui-flow-node': 'right', 'hybridflow-ui-chain-runs': 'left' },
                selected: { right: 'hybridflow-ui-flow-node', left: 'hybridflow-ui-chain-runs' },
            } },
        } });
        expect(view.ok()).toBe(true);

        await page.goto(`boards/${board.slug}`);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 55, y: 80 } });
        await page.getByRole('menuitem', { name: 'New System Script' }).click();
        const card = page.getByTestId('flow-node-card').filter({ has: page.getByRole('img', { name: 'System Script' }) });
        const panel = page.getByTestId('flow-node-panel');
        await expect(async () => {
            await card.click({ timeout: 3000 });
            await panel.getByTestId('flow-node-title').fill('Check report', { timeout: 3000 });
        }).toPass({ timeout: 15000 });
        await expect(panel.getByRole('spinbutton', { name: 'Timeout (seconds)' })).toHaveValue('300');
        const timeout = panel.getByRole('spinbutton', { name: 'Timeout (seconds)' });
        await timeout.fill('40');
        await timeout.press('Enter');
        const successor = panel.getByRole('combobox', { name: 'On success', exact: true });
        await successor.click();
        await page.locator('.ant-select-item-option', { hasText: 'Publish' }).click();
        const readLinks = async () => {
            const { flowNodes } = await (await request.get(path)).json();
            const script = flowNodes.find((node: { type: string }) => node.type === 'system-script');
            return script?.onSuccess?.flowNodes ?? [];
        };
        await expect.poll(readLinks).toEqual([publish.id]);
        const connector = card.getByTestId('flow-node-card-chain');
        const connect = async (targetId: string) => {
            const start = (await connector.boundingBox())!;
            const end = (await page.locator(`[data-flow-node-id="${targetId}"]`).boundingBox())!;
            await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
            await page.mouse.down();
            await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
            await page.mouse.up();
        };
        await connect(review.id);
        await expect.poll(readLinks).toEqual([review.id]);
        await connect((await card.getAttribute('data-flow-node-id'))!);
        await expect.poll(readLinks).toEqual([]);
        await successor.click();
        await page.getByRole('option', { name: 'Review', exact: true, selected: false }).click();
        await panel.getByRole('button', { name: 'Add exit code route' }).click();
        const code = panel.getByRole('combobox', { name: 'Exit code for route 1' });
        await code.fill('7');
        await page.locator('.ant-select-item-option-content', { hasText: /^7$/ }).click();
        const environment = { REPORT: '{{board.project}}', REPORT_TOKEN: `{{credential.${credentialId}.secret}}` };
        for (const [name, value] of Object.entries(environment)) {
            await panel.getByRole('textbox', { name: 'Environment variable name' }).fill(name);
            await panel.getByRole('button', { name: 'Add variable' }).click();
            await panel.getByRole('textbox', { name, exact: true }).fill(value);
        }
        const release = `terminal-release-${suffix}`;
        const source = "test -f ./article.md || exit 5\ntest -n \"$REPORT_TOKEN\" || exit 6\nprintf 'checked %s\\n' \"$REPORT\"\nprintf 'token %s\\n' \"$REPORT_TOKEN\" >&2\n"
            + `while [ ! -f ${release} ]; do sleep 0.1; done\nexit 7\n`;
        await panel.getByRole('textbox', { name: 'Task folder' }).fill('{{board.workingFolder}}');
        await panel.getByRole('textbox', { name: 'Shell script' }).fill(source);

        const cardTerminal = card.getByRole('button', { name: 'Open terminal', exact: true });
        await expect(cardTerminal).toBeDisabled();
        await card.getByTestId('play-flow-node').click();
        await page.getByTestId('chain-run-name').fill('Report check');
        await page.getByRole('button', { name: 'Start', exact: true }).click();
        const terminals = page.getByRole('region', { name: 'Script terminals' });
        const output = terminals.getByRole('region', { name: 'Terminal output' });
        await expect(terminals.getByText('Script running', { exact: true })).toBeVisible();
        await expect(output).toContainText('checked annual report');
        await expect(output).toContainText(`token ${'*'.repeat(fixtureToken.length)}`);
        await expect(output).not.toContainText(fixtureToken);
        await expect(terminals.getByRole('button', { name: 'Continue in shell' })).toHaveCount(0);
        const released = await request.put(`${workerApi()}/update?path=${encodeURIComponent(`${workingFolder.slice(1)}/${release}`)}`, {
            multipart: { file: { name: release, mimeType: 'text/plain', buffer: Buffer.from('ready') } },
        });
        expect(released.ok()).toBe(true);
        await expect.poll(async () => {
            const { flowNodes } = await (await request.get(path)).json();
            const script = flowNodes.find((node: { type: string }) => node.type === 'system-script');
            return {
                script: script?.script, timeout: script?.timeoutSeconds, environment: script?.environment, output: script?.output,
                review: flowNodes.find((node: { id: string }) => node.id === review.id).status,
                publish: flowNodes.find((node: { id: string }) => node.id === publish.id).status,
            };
        }).toEqual({ script: source, timeout: 40, environment, output: { exitCode: 7 }, review: 'todo', publish: 'ready' });

        await expect(terminals.getByText('Exit code 7', { exact: true })).toBeVisible();
        await terminals.getByRole('button', { name: 'Continue in shell' }).click();
        await expect(terminals.getByText('Shell open')).toBeVisible();
        await output.click();
        await page.keyboard.type("test -f ./article.md && cd /tmp && export CHECK=continued && printf 'first-%s\\n' \"$CHECK\"");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('first-continued');
        await flushViewState(page);
        await page.reload();
        await expect(output).toContainText('first-continued');
        await expect(terminals.getByText('Shell open')).toBeVisible();
        await output.click();
        await page.keyboard.type("printf 'second-%s-%s\\n' \"$CHECK\" \"$PWD\"");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('second-continued-/tmp');
        await page.keyboard.type('exit');
        await page.keyboard.press('Enter');
        await expect(terminals.getByRole('button', { name: 'Continue in shell' })).toBeEnabled();

        await terminals.getByRole('link', { name: 'Open task' }).click();
        await expect(panel).toBeVisible();
        await cardTerminal.click();
        await expect(output).toContainText('second-continued-/tmp');
        await terminals.getByRole('link', { name: 'Open task' }).click();
        await panel.getByText('Terminals (1)').click();
        await panel.getByRole('button', { name: /Check report · Report check/ }).click();
        await expect(output).toContainText('second-continued-/tmp');
        await page.getByRole('tab', { name: 'Chain runs', exact: true }).click();
        await page.getByRole('button', { name: 'Script logs for Report check' }).click();
        const logs = page.getByRole('dialog', { name: 'Script logs for Report check' });
        await expect(logs.getByText('Exit code 7', { exact: false })).toBeVisible();
        await expect(logs.getByText('checked annual report', { exact: true })).toBeVisible();
        await expect(logs.getByText(`token ${'*'.repeat(fixtureToken.length)}`, { exact: true })).toBeVisible();
        await expect(logs).not.toContainText(fixtureToken);
        await logs.getByRole('button', { name: 'Open terminal' }).click();
        await expect(output).toContainText('second-continued-/tmp');
    } finally {
        await request.delete(path);
        await request.delete(credential);
        await request.delete(`${workerApi()}/delete?path=${manifestFile}`);
        await flushViewState(page);
        await resetViewState();
    }
});

test('opens a terminal for a script reached through a chain and filters history by board', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const runner = `${workerApi()}/hybridflow-runner`;
    const suffix = crypto.randomUUID().slice(0, 8);
    const boards: { id: string; slug: string; name: string }[] = [];

    try {
        const starts: string[] = [];
        for (const name of ['Alpha', 'Beta']) {
            const boardResponse = await request.post(`${runner}/boards`, { data: { name: `${name} ${suffix}` } });
            expect(boardResponse.ok(), await boardResponse.text()).toBe(true);
            const { board } = await boardResponse.json();
            boards.push(board);
            const nodes = `${runner}/boards/${board.id}/flow-nodes`;
            const script = await request.post(nodes, { data: { flowNodes: [
                { type: 'system-script', title: `${name} script`, script: `echo output-${name}`, timeoutSeconds: 10 },
            ] } });
            expect(script.ok(), await script.text()).toBe(true);
            const { flowNodes: [target] } = await script.json();
            const start = await request.post(nodes, { data: { flowNodes: [
                { type: 'start', title: 'Begin', onSuccess: { flowNode: target.id } },
            ] } });
            expect(start.ok(), await start.text()).toBe(true);
            starts.push((await start.json()).flowNodes[0].id);
        }
        await page.goto(`boards/${boards[0].slug}`);
        await expect(page.getByTestId('content-canvas')).toBeVisible();
        for (const index of [1, 0]) {
            const played = await request.post(`${runner}/chain-runs/play`, { data: {
                path: boards[index].id, flowNodeId: starts[index], name: boards[index].name,
            } });
            expect(played.ok(), await played.text()).toBe(true);
            await expect.poll(async () => {
                const sessions = await (await request.get(`${runner}/terminals`)).json();
                return sessions.find((s: { boardId: string }) => s.boardId === boards[index].id)?.result;
            }).toBe('exited');
        }
        const panel = page.getByRole('region', { name: 'Script terminals' });
        const output = panel.getByRole('region', { name: 'Terminal output' });
        await expect(output).toContainText('output-Alpha');
        const session = panel.getByRole('combobox', { name: 'Terminal session' });
        await session.click();
        await expect(page.locator('.ant-select-item-option-content').filter({ hasText: 'Alpha script' })).toBeVisible();
        await expect(page.locator('.ant-select-item-option-content').filter({ hasText: 'Beta script' })).toHaveCount(0);
        await session.press('Escape');
        const header = page.locator('.ant-tabs-nav').getByRole('toolbar', { name: 'Terminal', exact: true });
        await expect(header.getByText('Board filter', { exact: true })).toHaveCount(0);
        const filter = header.getByRole('switch', { name: 'Filter terminals by board' });
        await expect(filter).toBeChecked();
        await expect(panel.getByRole('checkbox')).toHaveCount(0);
        await header.getByRole('button', { name: 'New terminal' }).click();
        await expect(filter).not.toBeChecked();
        await expect(panel.getByRole('link', { name: 'Open task' })).toHaveCount(0);
        await expect(panel.getByText('Shell open')).toBeVisible();
        await output.click();
        await page.keyboard.type("test -f welcome.md && printf 'root-%s\\n' verified");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('root-verified');
        await page.keyboard.type('exit');
        await page.keyboard.press('Enter');
        await expect(panel.getByRole('button', { name: 'Open shell' })).toBeEnabled();
        await filter.click();
        await expect(output).toContainText('output-Alpha');
        await filter.click();
        await session.click();
        await page.locator('.ant-select-item-option-content').filter({ hasText: 'Beta script' }).click();
        await expect(output).toContainText('output-Beta');
        await expect(output).not.toContainText('output-Alpha');
        const actions = panel.getByRole('button', { name: 'Terminal actions' });
        // Both completed runs can leave a dismissible notice over the session selector.
        for (const board of boards) {
            const notice = page.locator('.ant-message-notice').filter({ hasText: board.name }).filter({ hasText: 'played its last flow node' });
            if (await notice.isVisible()) {
                await notice.getByRole('button', { name: 'Close message' }).click();
                await expect(notice).toBeHidden();
            }
        }
        const picker = panel.locator('.ant-select');
        await picker.click({ button: 'right', position: { x: 12, y: 8 } });
        const selectBox = (await picker.boundingBox())!;
        const pointer = { x: Math.round(selectBox.x + 12), y: Math.round(selectBox.y + 8) };
        const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Archive terminal' }) });
        await expect(menu).toBeVisible();
        await expect.poll(async () => {
            const box = await menu.boundingBox();
            return box && Math.abs(box.x - pointer.x) < 4 && Math.abs(box.y - pointer.y) < 4;
        }).toBe(true);
        await page.getByRole('menuitem', { name: 'Archive terminal' }).click();
        await session.click();
        await expect(page.locator('.ant-select-item-group', { hasText: 'Archived' })).toBeVisible();
        await page.locator('.ant-select-item-option-content').filter({ hasText: 'Beta script' }).click();
        await expect(output).toContainText('output-Beta');
        await actions.press('Shift+F10');
        await page.getByRole('menuitem', { name: 'Restore terminal' }).click();
        await actions.click();
        await expect(page.getByRole('menuitem', { name: 'Archive terminal' })).toBeVisible();
        await page.getByRole('menuitem', { name: 'Delete terminal' }).click();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(output).not.toContainText('output-Beta');
        await expect.poll(async () => {
            const sessions = await (await request.get(`${runner}/terminals`)).json();
            return sessions.some((s: { boardId: string }) => s.boardId === boards[1].id);
        }).toBe(false);
    } finally {
        for (const board of boards) await request.delete(`${runner}/boards/${board.id}`);
        await flushViewState(page);
        await resetViewState();
    }
});

test('selects a worker container profile and continues in the same profile', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL || process.env.KIAO_TEST_CONTAINER_EXEC !== '1',
        'requires the throwaway store and the local Docker probe image');
    const runner = `${workerApi()}/hybridflow-runner`;
    const created = await request.post(`${runner}/boards`, { data: { name: `Container ${crypto.randomUUID().slice(0, 8)}` } });
    expect(created.ok()).toBe(true);
    const { board } = await created.json();
    const path = `${runner}/boards/${board.id}`;
    try {
        const nodes = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [{
            title: 'Read documents', type: 'system-script', script: "sh -ec 'test -f ./article.md && test ! -e .kiao-config && echo script-$(id -u)'",
        }] } });
        expect(nodes.ok()).toBe(true);
        const { flowNodes: [node] } = await nodes.json();
        await request.put(`${workerApi()}/config/dashboard-view-state.json`, { data: {
            version: 1, folders: {}, files: {}, global: { toolBars: {
                placement: { 'hybridflow-ui-flow-node': 'right' }, selected: { right: 'hybridflow-ui-flow-node' },
            } },
        } });
        await page.goto(`boards/${board.slug}`);
        const card = page.getByTestId('flow-node-card').filter({ hasText: 'Read documents' });
        await card.click();
        const profiles = page.getByRole('combobox', { name: 'Execution profile' });
        const selection = page.locator('.ant-select').filter({ has: profiles });
        const folder = page.getByRole('textbox', { name: 'Task folder' });
        await expect(selection).toHaveText('Worker host');
        await profiles.click();
        await page.getByRole('option', { name: 'read-works', exact: true }).click();
        await folder.fill('/works/beta');
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes[0]).toMatchObject({
            containerProfile: 'read-works', workingFolder: '/works/beta',
        });
        await page.reload();
        await card.click();
        await expect(selection).toHaveText('read-works');
        await expect(folder).toHaveValue('/works/beta');
        const stale = await request.post(`${runner}/container-profiles/other/play`, { data: { path: board.id, flowNodeId: node.id } });
        expect(stale.status()).toBe(409);
        await card.getByTestId('play-flow-node').click();
        await page.getByTestId('chain-run-name').fill('Profile check');
        const profiledPlay = page.waitForResponse(res => res.url().endsWith('/container-profiles/read-works/play'));
        await page.getByRole('button', { name: 'Start', exact: true }).click();
        expect((await profiledPlay).ok()).toBe(true);
        const terminal = page.getByRole('region', { name: 'Script terminals' });
        const output = terminal.getByRole('region', { name: 'Terminal output' });
        await expect(output).toContainText('script-65534');
        await expect(terminal.getByText('Exit code 0', { exact: true })).toBeVisible();
        await terminal.getByRole('button', { name: 'Continue in shell' }).click();
        await expect(terminal.getByText('Shell open')).toBeVisible();
        await output.click();
        await page.keyboard.type("test ! -e /var/run/docker.sock && test ! -e .kiao-config && printf 'shell-%s-%s\\n' \"$(id -u)\" \"$PWD\"; exit");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('shell-65534-/workspace/documents/beta');
        await expect(terminal.getByRole('button', { name: 'Continue in shell' })).toBeEnabled();

        const removed = await request.patch(`${path}/flow-nodes/${node.id}`, { data: { containerProfile: 'unavailable' } });
        expect(removed.ok()).toBe(true);
        const again = await request.post(`${runner}/chain-runs/play`, { data: { path: board.id, flowNodeId: node.id, name: 'Missing profile' } });
        expect(again.ok()).toBe(true);
        await expect(terminal.getByText('Log only · profile unavailable at launch')).toBeVisible();
        await expect(terminal.getByRole('button', { name: 'Continue in shell' })).toHaveCount(0);
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
