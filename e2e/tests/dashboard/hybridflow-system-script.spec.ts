import { test, expect, flushViewState, resetViewState, workerApi } from '../harness';

test('streams a system script into its task terminal, masks credentials and continues in a shell', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    test.setTimeout(100_000);
    page.setDefaultTimeout(12000);

    const boardApi = `${workerApi()}/hybridflow-runner/boards`;
    const suffix = crypto.randomUUID().slice(0, 8);
    const created = await request.post(boardApi, { data: { name: `Script ${suffix}`, values: { project: 'annual report' } } });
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
        await expect(entry.getByText('Local to this project')).toBeVisible();
        await expect(entry.getByText(credentialId)).toBeVisible();
        await entry.getByLabel('Value', { exact: true }).fill(fixtureToken);
        await entry.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(entry.getByText('Configured', { exact: true })).toBeVisible();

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
        const source = "test -n \"$REPORT_TOKEN\" || exit 6\nprintf 'checked %s\\n' \"$REPORT\"\nprintf 'token %s\\n' \"$REPORT_TOKEN\" >&2\n"
            + `while [ ! -f ${release} ]; do sleep 0.1; done\nexit 7\n`;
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
        const released = await request.put(`${workerApi()}/update?path=${release}`, {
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
        await page.keyboard.type("cd /tmp && export CHECK=continued && printf 'first-%s\\n' \"$CHECK\"");
        await page.keyboard.press('Enter');
        await expect(output).toContainText('first-continued');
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
        const header = panel.getByRole('toolbar', { name: 'Terminals' });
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
        await panel.getByRole('button', { name: 'Archive terminal' }).click();
        await session.click();
        await expect(page.locator('.ant-select-item-group', { hasText: 'Archived' })).toBeVisible();
        await page.locator('.ant-select-item-option-content').filter({ hasText: 'Beta script' }).click();
        await expect(output).toContainText('output-Beta');
        await panel.getByRole('button', { name: 'Restore terminal' }).click();
        await expect(panel.getByRole('button', { name: 'Archive terminal' })).toBeVisible();
        await panel.getByRole('button', { name: 'Delete terminal' }).click();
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
