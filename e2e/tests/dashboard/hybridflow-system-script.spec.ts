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
        const scriptAccess = entry.getByLabel('Allow Hybridflow scripts to read this value');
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

        await page.goto(`hybridflow/boards/${board.slug}`);
        await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 55, y: 80 } });
        await page.getByRole('menuitem', { name: 'New Script', exact: true }).click();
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
        await panel.getByRole('tab', { name: 'Options', exact: true }).click();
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
        const code = panel.getByRole('combobox', { name: 'Exit codes' });
        await code.fill('7');
        await page.locator('.ant-select-item-option-content', { hasText: /^7$/ }).click();
        await code.press('Escape');
        const environment = { REPORT: '{{board.project}}', REPORT_TOKEN: `{{credential.${credentialId}.secret}}` };
        for (const [name, value] of Object.entries(environment)) {
            await panel.getByRole('textbox', { name: 'Environment variable name' }).fill(name);
            await panel.getByRole('button', { name: 'Add variable' }).click();
            await panel.getByRole('textbox', { name, exact: true }).fill(value);
        }
        const release = `terminal-release-${suffix}`;
        const source = "test -f ./article.md || exit 5\ntest -n \"$REPORT_TOKEN\" || exit 6\nprintf 'checked %s\\n' \"$REPORT\"\nprintf 'token %s\\n' \"$REPORT_TOKEN\" >&2\n"
            + `while [ ! -f ${release} ]; do sleep 0.1; done\nexit 7\n`;
        await panel.getByRole('tab', { name: 'Spec', exact: true }).click();
        await panel.getByRole('textbox', { name: 'Task folder' }).fill('{{board.workingFolder}}');
        await panel.getByRole('textbox', { name: 'Script source' }).click();
        await page.keyboard.insertText(source);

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
        const scriptId = await card.getAttribute('data-flow-node-id');
        const scriptUrl = new RegExp(`/hybridflow/boards/${board.slug}/flow-nodes/${scriptId}$`);
        await expect(page).toHaveURL(scriptUrl);
        await page.reload();
        await expect(panel.getByTestId('flow-node-title')).toHaveValue('Check report');
        await page.getByRole('tab', { name: 'Terminal', exact: true }).click();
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
        await expect(page).toHaveURL(scriptUrl);
        await cardTerminal.click();
        await expect(output).toContainText('second-continued-/tmp');
        await terminals.getByRole('link', { name: 'Open task' }).click();
        await panel.getByRole('tab', { name: 'Result', exact: true }).click();
        await expect(panel.getByText('Exit code 7', { exact: true })).toBeVisible();
        await panel.getByRole('button', { name: /Check report · Report check/ }).click();
        await expect(output).toContainText('second-continued-/tmp');
        await page.getByRole('tab', { name: 'Chain runs', exact: true }).click();
        await page.getByRole('treeitem').filter({ hasText: 'Report check' }).hover();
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
    // A timeout can leave the previous attempt's board filter disabled.
    await resetViewState();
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
        await page.goto(`hybridflow/boards/${boards[0].slug}`);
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
        // The completion notices can cover options in the open session list.
        for (const board of boards) {
            const notice = page.getByRole('alert').filter({ hasText: board.name }).filter({ hasText: 'played its last flow node' });
            await notice.getByRole('button', { name: 'Close message' }).click();
            await expect(notice).toBeHidden();
        }
        const session = panel.getByRole('combobox', { name: 'Terminal session' });
        const alphaOption = page.getByRole('option', { name: `Alpha script · ${boards[0].name} ·` });
        const betaOption = page.getByRole('option', { name: `Beta script · ${boards[1].name} ·` });
        const header = page.locator('.ant-tabs-nav').getByRole('toolbar', { name: 'Terminal', exact: true });
        await expect(header.getByText('Board filter', { exact: true })).toHaveCount(0);
        const filter = header.getByRole('switch', { name: 'Filter terminals by board' });
        await expect(filter).toBeChecked();
        await expect(panel.getByRole('checkbox')).toHaveCount(0);
        await session.click();
        await expect(alphaOption).toBeVisible();
        await expect(betaOption).toHaveCount(0);
        await session.press('Escape');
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
        await betaOption.click();
        await expect(output).toContainText('output-Beta');
        await expect(output).not.toContainText('output-Alpha');
        const remove = panel.getByRole('button', { name: 'Remove terminal' });
        await panel.getByRole('button', { name: 'Rename terminal' }).click();
        const name = panel.getByRole('textbox', { name: 'Terminal name' });
        await name.fill('Beta renamed');
        await name.press('Enter');
        await expect(panel.getByText(/Beta renamed ·/)).toBeVisible();
        await remove.click();
        const removal = page.getByRole('dialog', { name: 'Remove “Beta renamed”?' });
        await removal.getByRole('button', { name: 'Cancel' }).click();
        await expect(output).toContainText('output-Beta');
        await remove.click();
        await removal.getByRole('button', { name: 'Archive' }).click();
        await expect(output).not.toContainText('output-Beta');
        await session.click();
        await expect(page.locator('.ant-select-item-group', { hasText: 'Archived' })).toBeVisible();
        await page.getByRole('option', { name: `Beta renamed · ${boards[1].name} ·` }).click();
        await expect(output).toContainText('output-Beta');
        const restore = panel.getByRole('button', { name: 'Restore terminal' });
        await restore.click();
        await expect(restore).toHaveCount(0);
        await remove.click();
        await removal.getByRole('button', { name: 'Delete' }).click();
        await expect(output).not.toContainText('output-Beta');
        await expect.poll(async () => {
            const sessions = await (await request.get(`${runner}/terminals`)).json();
            return sessions.some((s: { boardId: string }) => s.boardId === boards[1].id);
        }).toBe(false);

        const alpha = page.locator('[data-flow-node-id]').filter({ hasText: 'Alpha script' });
        await alpha.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Remove node…' }).click();
        await page.getByRole('dialog', { name: 'Remove “Alpha script”?' }).getByRole('button', { name: 'Delete' }).click();
        const linked = page.getByRole('dialog', { name: 'Remove the linked terminal too?' });
        await linked.getByRole('button', { name: 'Archive' }).click();
        await expect(alpha).toHaveCount(0);
        await expect.poll(async () => {
            const sessions = await (await request.get(`${runner}/terminals`)).json();
            return sessions.find((s: { boardId: string }) => s.boardId === boards[0].id)?.archived;
        }).toBe(true);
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
        await page.goto(`hybridflow/boards/${board.slug}`);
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

test('edits and runs Python and Node.js in the compact script panel', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const runner = `${workerApi()}/hybridflow-runner`;
    const created = await request.post(`${runner}/boards`, { data: { name: `Languages ${crypto.randomUUID()}` } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = `${runner}/boards/${board.slug}`;
    try {
        const seeded = await request.post(`${path}/flow-nodes`, { data: { flowNodes: [{ type: 'system-script', title: 'Language check' }] } });
        await expect(seeded).toBeOK();
        const { flowNodes: [node] } = await seeded.json();
        const open = () => page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${node.id}`);
        const saved = async () => (await (await request.get(path)).json()).flowNodes[0];
        await open();
        const panel = page.getByTestId('flow-node-panel');
        const spec = panel.getByRole('tabpanel', { name: 'Spec', exact: true });
        const type = page.getByRole('combobox', { name: 'Script type' });
        const typeFrame = spec.locator('.ant-select').filter({ has: type });
        const profile = spec.getByRole('combobox', { name: 'Execution profile' });
        const row = spec.locator('.kiao-form-row').filter({ has: type });
        const source = spec.getByRole('textbox', { name: 'Script source' });
        await expect(typeFrame).toHaveText('System');
        await expect(typeFrame).toHaveCSS('height', '23px');
        const controlSize = await panel.evaluate(el => getComputedStyle(el).getPropertyValue('--kiao-control-font-size').trim());
        await expect(typeFrame.locator('.ant-select-content')).toHaveCSS('font-size', controlSize);
        await expect(spec.getByRole('textbox', { name: 'Task folder' })).toHaveCSS('font-size', controlSize);
        await expect(typeFrame.locator('[title]:not([title=""])')).toHaveCount(0);
        await expect(row).toHaveCSS('column-gap', '7px');
        await expect(spec.locator('.kiao-form-stack')).toHaveCSS('row-gap', '7px');
        await expect(source).toHaveClass(/cm-content/);
        await expect(source).toHaveAttribute('aria-required', 'true');
        await expect(profile).toBeVisible();
        await panel.getByRole('tab', { name: 'Result', exact: true }).click();
        await expect(panel.getByText('No result yet.')).toBeVisible();
        await panel.getByRole('tab', { name: 'Spec', exact: true }).click();

        for (const [label, scriptType, script, expected] of [
            ['Python', 'python', 'print("Python ready")', 'Python ready'],
            ['Node.js', 'nodejs', 'console.log("Node ready")', 'Node ready'],
        ]) {
            await type.click();
            await page.getByRole('option', { name: label, exact: true }).click();
            await expect(typeFrame).toHaveText(label);
            if (scriptType === 'nodejs') await expect(source).toContainText('Python ready');
            await source.click();
            await source.press('ControlOrMeta+a');
            await page.keyboard.insertText(script);
            await panel.getByRole('tab', { name: 'Options', exact: true }).click();
            await panel.getByRole('tab', { name: 'Spec', exact: true }).click();
            await expect(source).toHaveText(script);
            await expect.poll(saved).toMatchObject({ scriptType, script });
            await page.reload();
            await expect(typeFrame).toHaveText(label);
            await expect(source).toHaveText(script);
            const played = await request.post(`${runner}/chain-runs/play`, { data: { path: board.id, flowNodeId: node.id } });
            await expect(played).toBeOK();
            await expect(page.getByRole('region', { name: 'Terminal output' })).toContainText(expected);
            await expect.poll(saved).toMatchObject({ status: 'done', output: { exitCode: 0 } });
            await open();
        }
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});

test('shows a validated script export alongside its terminal and sends it to the next script', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const runner = workerApi() + '/hybridflow-runner';
    const created = await request.post(runner + '/boards', { data: { name: 'Exports ' + crypto.randomUUID() } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const path = runner + '/boards/' + board.slug;
    const [schema, produce, consume] = Array.from({ length: 3 }, () => crypto.randomUUID());
    try {
        const seeded = await request.post(path + '/flow-nodes', { data: { flowNodes: [
            { id: schema, type: 'value', title: 'Revision', valueType: 'json-schema',
                value: { type: 'object', required: ['revision'], properties: { revision: { type: 'string' } } } },
            { id: produce, type: 'system-script', title: 'Export revision', outputType: schema,
                script: "echo '```output\n{\"revision\":\"report-42\"}\n```'", onSuccess: { flowNodes: [consume] } },
            { id: consume, type: 'system-script', title: 'Check revision', inputType: schema,
                environment: { REVISION: '{{input.revision}}' }, script: 'test "$REVISION" = report-42' },
        ] } });
        await expect(seeded).toBeOK();
        const played = await request.post(runner + '/chain-runs/play', { data: { path: board.id, flowNodeId: produce } });
        await expect(played).toBeOK();
        await expect.poll(async () => (await (await request.get(path)).json()).flowNodes
            .find((node: { id: string }) => node.id === consume).status).toBe('done');
        await page.goto(`hybridflow/boards/${board.slug}/flow-nodes/${produce}`);
        const panel = page.getByTestId('flow-node-panel');
        await panel.getByRole('tab', { name: 'Result', exact: true }).click();
        const result = panel.getByTestId('flow-node-result');
        await expect(result).toBeVisible();
        await result.getByRole('button', { name: 'JSON', exact: true }).click();
        await expect(result.locator('.cm-content')).toContainText('report-42');
        await expect(panel.getByRole('region', { name: 'Terminals' })).toContainText('Exit code 0');
    } finally {
        await request.delete(path);
        await flushViewState(page);
        await resetViewState();
    }
});
