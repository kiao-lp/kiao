import { test, expect, workerApi, fileUrl, flushViewState, resetViewState, type Page } from '../harness';

const panel = (page: Page) => page.getByTestId('tool-bar-right');
const subtitle = (page: Page) => page.locator('[role="status"][data-position]');

type AudioWindow = Window & { demoAudio?: HTMLAudioElement };

function silentWav(seconds: number) {
    const sampleRate = 8000;
    const bytes = seconds * sampleRate * 2;
    const wav = Buffer.alloc(44 + bytes);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(bytes, 40);
    return wav;
}

test.beforeEach(async ({ page, request }) => {
    await resetViewState();
    await page.setViewportSize({ width: 1600, height: 840 });
    const response = await request.put(workerApi() + '/config/dashboard-view-state.json', {
        data: { version: 1, global: { toolBars: { selected: { right: 'demo' } } }, folders: {}, files: {} },
    });
    await expect(response).toBeOK();
});

test.afterEach(async ({ page }) => {
    await flushViewState(page);
    await resetViewState();
});

test('creates a script, validates edits and keeps playing after the panel disappears', async ({ page, request }) => {
    const path = 'smoke/timing.demo.srt';
    await page.clock.install();
    await page.goto('smoke');
    const demo = panel(page);
    const start = demo.getByRole('button', { name: 'Start demo' });
    await expect(start).toBeDisabled();
    const create = demo.getByRole('button', { name: 'New demo script' });
    await create.hover();
    await expect(page.getByRole('tooltip').locator('strong')).toHaveText('New demo script');
    await expect(create).not.toHaveAttribute('title');
    await create.click();
    const dialog = page.getByRole('dialog', { name: 'New demo script' });
    const name = dialog.getByRole('textbox', { name: 'Script name' });
    await name.fill('tour');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(dialog.getByRole('alert')).toContainText('already in use');
    try {
        await name.fill('timing');
        await dialog.getByRole('button', { name: 'Create' }).click();
        const editor = demo.getByRole('textbox', { name: 'Demo script' });
        await expect(editor).toContainText('Welcome to the demonstration.');
        await editor.fill('1\n00:00:05,000 --> 00:00:01,000\nInvalid');
        await expect(demo.getByRole('alert')).toContainText('Line 2');
        await expect(editor).toHaveAttribute('aria-invalid', 'true');
        await expect(start).toBeDisabled();
        const script = '00:00:00,000 --> 00:00:30,000 top\nOpening\n\n00:00:30,000 --> 00:01:00,000 bottom\nClosing';
        await editor.fill(script);
        await start.click();
        await expect(subtitle(page)).toHaveText('Opening');
        await expect(subtitle(page)).toHaveAttribute('data-position', 'top');
        await editor.fill(script.replace('Closing', 'Edited'));
        await page.getByTestId('bar-toggle-right').click();
        await expect(demo).toHaveCount(0);
        await page.clock.fastForward(31000);
        await expect(subtitle(page)).toHaveText('Closing');
        await expect(subtitle(page)).toHaveAttribute('data-position', 'bottom');
        await expect.poll(async () => (await request.get(fileUrl(path))).text()).toContain('Edited');
        await page.getByTestId('bar-toggle-right').click();
        await expect(editor).toContainText('Edited');
        await expect(demo.getByRole('button', { name: 'Stop demo' })).toBeVisible();
        await page.clock.fastForward(31000);
        await expect(subtitle(page)).toHaveCount(0);
        await expect(start).toBeEnabled();
    } finally {
        await request.delete(workerApi() + '/delete?path=' + path);
    }
});

test('changes subtitle area and style live, remembers settings and leaves hidden areas empty', async ({ page }) => {
    await page.goto('smoke/tour.demo.srt');
    const demo = panel(page);
    const controls = demo.getByRole('button', { name: 'Demo settings' });
    const editor = demo.getByRole('textbox', { name: 'Demo script' });
    await expect(editor).toContainText('Welcome to the tour.');
    await page.getByTestId('bar-toggle-center-2').click();
    await controls.click();
    const first = page.getByTestId('tool-bar-center');
    const settings = first.getByRole('dialog', { name: 'Demo settings' });
    await expect(settings).toBeVisible();
    const size = settings.getByRole('spinbutton', { name: 'Subtitle size (px)' });
    await size.fill('42');
    const changeArea = async (label: string) => {
        await settings.getByRole('combobox', { name: 'Subtitle area' }).click();
        await page.locator('.ant-select-item-option-content').filter({ hasText: label }).click();
    };
    await changeArea('First central area');
    await demo.getByRole('button', { name: 'Start demo' }).click();
    const caption = subtitle(page);
    await expect(caption).toHaveCSS('font-size', '42px');
    await expect(caption).toHaveCSS('pointer-events', 'none');
    const inArea = (area: string) => page.locator(`#centralAreas > [data-split-part="${area}"]`).locator('[role="status"][data-position]');
    await expect(inArea('center')).toBeVisible();
    await changeArea('Second central area');
    await expect(inArea('center-2')).toBeVisible();
    await page.getByTestId('bar-toggle-center-2').click();
    await expect(settings).toContainText('Show the second central area');
    await expect(caption).toHaveCount(0);
    await page.getByTestId('bar-toggle-center-2').click();
    await expect(inArea('center-2')).toBeVisible();
    await demo.getByRole('button', { name: 'Stop demo' }).click();
    await expect(caption).toHaveCount(0);
    await flushViewState(page);
    await page.reload();
    await controls.click();
    await expect(size).toHaveValue('42');
    await expect(settings).toContainText('Second central area');
    await expect(caption).toHaveCount(0);
});

test('stores audio with each script and synchronizes it with subtitles and navigation', async ({ page, request }) => {
    const scriptPath = 'smoke/audio.demo.srt';
    const audioPath = 'smoke/demo narration.wav';
    const movedAudio = 'smoke/renamed narration.wav';
    const script = '00:00:00,000 --> 00:00:01,000\nOpening\n\n00:00:01,000 --> 00:00:04,000\n@open 2 /folder-a/note.md\nClosing\n';
    let releaseDownload!: () => void;
    const download = new Promise<void>(resolve => { releaseDownload = resolve; });
    await page.route(url => url.pathname === '/api/files/getFile' && url.searchParams.get('path') === audioPath,
        async route => {
            await download;
            await route.continue();
        });
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            if (this instanceof HTMLAudioElement) (window as AudioWindow).demoAudio = this;
            return play.call(this);
        };
    });
    const audio = () => page.evaluate(() => {
        const element = (window as AudioWindow).demoAudio;
        return element && { paused: element.paused, hasSource: element.hasAttribute('src') };
    });

    try {
        for (const file of [
            { path: scriptPath, mimeType: 'text/plain', buffer: Buffer.from(script) },
            { path: audioPath, mimeType: 'audio/wav', buffer: silentWav(8) },
        ]) {
            await expect(await request.put(workerApi() + '/update?path=' + encodeURIComponent(file.path), {
                multipart: { file: { name: file.path, mimeType: file.mimeType, buffer: file.buffer } },
            })).toBeOK();
        }
        await page.goto(scriptPath);
        const demo = panel(page);
        const editor = demo.getByTestId('demo-editor');
        const audioTab = editor.getByRole('tab', { name: 'Audio', exact: true });
        const audioFile = editor.getByRole('combobox', { name: 'Audio file' });
        const picker = editor.getByRole('group', { name: 'Demo audio' }).locator('.ant-select');
        const audioValue = picker.locator('.ant-select-content');
        const settingsButton = demo.getByRole('button', { name: 'Demo settings' });
        const settings = page.getByRole('dialog', { name: 'Demo settings' });
        const playAudio = settings.getByRole('checkbox', { name: 'Play audio' });
        const start = demo.getByRole('button', { name: 'Start demo' });
        const stop = demo.getByRole('button', { name: 'Stop demo' });
        await page.setViewportSize({ width: 1120, height: 740 });
        await audioTab.click();
        await expect(picker).toBeInViewport();
        await page.setViewportSize({ width: 1600, height: 840 });
        await expect(audioValue).toHaveText('Choose an audio file');
        await audioFile.click();
        await page.locator('.ant-select-item-option-content').filter({ hasText: '/' + audioPath }).click();
        await expect(audioValue).toHaveText('/' + audioPath);
        await expect.poll(async () => (await request.get(fileUrl(scriptPath))).text()).toBe(`@audio /${audioPath}\n${script}`);
        await settingsButton.click();
        await expect(playAudio).not.toBeChecked();
        await settings.getByRole('button', { name: 'Close', exact: true }).click();

        await start.click();
        await expect(subtitle(page)).toHaveText('Opening');
        expect(await audio()).toBeUndefined();
        await stop.click();

        await settingsButton.click();
        await playAudio.press('Space');
        await expect(playAudio).toBeChecked();
        await playAudio.hover();
        await expect(page.getByRole('tooltip').filter({ hasText: 'Play audio' }).locator('strong')).toHaveText('Play audio');
        await expect(playAudio).not.toHaveAttribute('title');
        await flushViewState(page);
        await page.goto('smoke/tour.demo.srt');
        await audioTab.click();
        await expect(audioValue).toHaveText('Choose an audio file');
        await expect(editor.getByRole('button', { name: 'Clear audio file' })).toHaveCount(0);
        await settingsButton.click();
        await expect(playAudio).toBeChecked();
        await settings.getByRole('button', { name: 'Close', exact: true }).click();
        await page.goto(scriptPath);
        await audioTab.click();
        await expect(audioValue).toHaveText('/' + audioPath);

        await start.click();
        await expect(demo.getByRole('status')).toHaveText('Loading demo audio…');
        await expect(subtitle(page)).toHaveCount(0);
        releaseDownload();
        await expect(subtitle(page)).toHaveText('Opening');
        await expect.poll(audio).toEqual({ paused: false, hasSource: true });
        await stop.click();
        await expect(subtitle(page)).toHaveCount(0);
        await expect.poll(audio).toEqual({ paused: true, hasSource: false });

        await start.click();
        await expect(subtitle(page)).toHaveText('Opening');
        const transition = page.waitForFunction(() => {
            const text = document.querySelector('[role="status"][data-position]')?.textContent;
            return text === 'Closing' && (window as AudioWindow).demoAudio?.currentTime;
        });
        await page.getByTestId('bar-toggle-right').click();
        await expect(demo).toHaveCount(0);
        const position = await (await transition).jsonValue();
        expect(position).toBeGreaterThanOrEqual(1);
        expect(position).toBeLessThan(1.5);
        await expect(page.getByTestId('tool-bar-center-2').getByTestId('secondary-document-panel')).toContainText('Note inside folder');
        await expect(subtitle(page)).toHaveCount(0);
        await expect.poll(audio).toEqual({ paused: true, hasSource: false });
        await page.getByTestId('bar-toggle-right').click();
        await expect(start).toBeEnabled();

        const rename = new URLSearchParams({ path: audioPath, newPath: movedAudio });
        await expect(await request.post(`${workerApi()}/rename?${rename}`)).toBeOK();
        await expect.poll(async () => (await request.get(fileUrl(scriptPath))).text()).toBe(`@audio /${movedAudio}\n${script}`);
        await audioTab.click();
        await expect(audioValue).toHaveText('/' + movedAudio);
        await editor.getByRole('button', { name: 'Clear audio file' }).click();
        await expect(audioValue).toHaveText('Choose an audio file');
        await expect.poll(async () => (await request.get(fileUrl(scriptPath))).text()).toBe(script);
    } finally {
        releaseDownload();
        for (const path of [scriptPath, audioPath, movedAudio]) await request.delete(workerApi() + '/delete?path=' + encodeURIComponent(path));
    }
});

test('opens Dashboard and web URLs in the requested central areas during a demo', async ({ page, request }) => {
    const path = 'smoke/visit.demo.srt';
    const script = `00:00:00,000 --> 00:00:10,000
@open 1 /welcome.md
@open 2 https://example.test/second

00:00:10,000 --> 00:00:20,000
@open 1 https://example.test/first
@open 2 /folder-a/note.md
`;
    await expect(await request.put(workerApi() + '/update?path=' + path, {
        multipart: { file: { name: path, mimeType: 'text/plain', buffer: Buffer.from(script) } },
    })).toBeOK();
    await page.route('https://example.test/*', route => route.fulfill({
        contentType: 'text/html', body: `<h1>${new URL(route.request().url()).pathname.slice(1)} page</h1>`,
    }));
    try {
        await page.clock.install();
        await page.goto(path);
        const first = page.getByTestId('tool-bar-center');
        const second = page.getByTestId('tool-bar-center-2');
        const demo = panel(page);
        await expect(second).toHaveCount(0);
        await demo.getByRole('button', { name: 'Start demo' }).click();
        await expect(page).toHaveURL(/\/welcome\.md$/);
        await expect(first.getByRole('tab', { name: 'Document', exact: true })).toHaveAttribute('aria-selected', 'true');
        await expect(second.frameLocator('iframe').getByRole('heading', { name: 'second page' })).toBeVisible();
        await page.clock.fastForward(11000);
        await expect(first.frameLocator('iframe').getByRole('heading', { name: 'first page' })).toBeVisible();
        await expect(second.getByTestId('secondary-document-panel')).toContainText('Note inside folder');
        await page.clock.fastForward(11000);
        await expect(demo.getByRole('button', { name: 'Start demo' })).toBeEnabled();
        await expect(first.frameLocator('iframe').getByRole('heading', { name: 'first page' })).toBeVisible();
        await first.getByRole('button', { name: 'Close page' }).click();
        await expect(first.getByRole('tab', { name: 'Document', exact: true })).toHaveAttribute('aria-selected', 'true');
    } finally {
        await request.delete(workerApi() + '/delete?path=' + path);
    }
});

test('plays without Hybridflow and stacks settings over the last active central panel', async ({ page, request }) => {
    page.setDefaultTimeout(10000);
    await page.route('**/config/dashboard.json', route => route.fulfill({ json: { plugins: ['demo'] } }));
    const toolBars = {
        secondCentralArea: true,
        placement: { 'file-navigation-tree': 'center-2' },
        selected: { right: 'demo', 'center-2': 'file-navigation-tree' },
    };
    await expect(await request.put(workerApi() + '/config/dashboard-view-state.json', {
        data: { version: 1, global: { toolBars, fileBrowser: { viewMode: 'grid' } }, folders: {}, files: {} },
    })).toBeOK();
    await page.goto('smoke');
    const row = page.getByTestId('browser-item-smoke/tour.demo.srt');
    await row.click({ button: 'right', timeout: 5000 });
    await page.getByRole('menuitem', { name: 'Open in Demo' }).press('Enter', { timeout: 5000 });
    const demo = panel(page);
    await expect(demo.getByRole('textbox', { name: 'Demo script' })).toContainText('Welcome to the tour.');
    await expect(row).toBeVisible();
    const second = page.getByTestId('tool-bar-center-2');
    await second.getByTestId('nav-refresh-tree').click();
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Configuration…', exact: true }).click();
    const configuration = second.getByTestId('central-panel-configuration');
    await expect(configuration).toBeVisible();
    await demo.getByRole('button', { name: 'Demo settings' }).click();
    const settings = second.getByRole('dialog', { name: 'Demo settings' });
    await expect(settings).toBeVisible();
    await expect(configuration).toBeHidden();
    await settings.getByRole('button', { name: 'Close' }).click();
    await expect(configuration).toBeVisible();
    await demo.getByRole('button', { name: 'Start demo' }).click();
    await expect(subtitle(page)).toHaveText('Welcome to the tour.');
    await demo.getByRole('button', { name: 'Stop demo' }).click();
});

test('opens a live board in the second area and marks nodes and directed paths', async ({ page, request }) => {
    test.skip(!process.env.E2E_HYBRIDFLOW_URL, 'requires a throwaway hybridflow-store instance');
    const api = workerApi() + '/hybridflow-runner/boards';
    const created = await request.post(api, { data: { name: 'Tour ' + crypto.randomUUID() } });
    await expect(created).toBeOK();
    const { board } = await created.json();
    const from = crypto.randomUUID();
    const to = crypto.randomUUID();
    const path = 'board.demo.srt';
    try {
        const result = await request.post(`${api}/${board.id}/flow-nodes`, { data: { flowNodes: [
            { id: from, title: 'Write', type: 'human', spot: { x: 30, y: 90 }, onSuccess: { flowNode: to } },
            { id: to, title: 'Read', type: 'human', spot: { x: 430, y: 220 } },
        ] } });
        await expect(result).toBeOK();
        const script = `00:00:00,000 --> 00:00:30,000 top
@open 2 /hybridflow/boards/${board.slug}
@node /hybridflow/boards/${board.slug}/flow-nodes/${from}
Write a note

00:00:30,000 --> 00:01:00,000
@path ${from} -> ${to}`;
        await expect(await request.put(workerApi() + '/update?path=' + path, {
            multipart: { file: { name: path, mimeType: 'text/plain', buffer: Buffer.from(script) } },
        })).toBeOK();
        await page.clock.install();
        await page.goto(path);
        const demo = panel(page);
        const first = page.locator(`[data-flow-node="${from}"]`);
        const second = page.locator(`[data-flow-node="${to}"]`);
        const line = page.getByTestId('content-link');
        const highlight = page.locator('[data-highlight-path]');
        await expect(demo.getByRole('textbox', { name: 'Demo script' })).toContainText('Write a note');
        await demo.getByRole('button', { name: 'Demo settings' }).click();
        const settings = page.getByTestId('tool-bar-center').getByRole('dialog', { name: 'Demo settings' });
        await settings.getByRole('spinbutton', { name: 'Highlight thickness (px)' }).fill('7');
        await settings.getByRole('button', { name: 'Close' }).click();
        await demo.getByRole('button', { name: 'Start demo' }).click();
        await expect(page.getByTestId('tool-bar-center-2').getByTestId('board-panel')).toBeVisible();
        await expect(page.getByTestId('tool-bar-center').getByRole('tab', { name: 'Document', exact: true })).toHaveAttribute('aria-selected', 'true');
        await expect(line).toBeVisible();
        await expect(first).toHaveCSS('outline-width', '7px');
        await expect(second).toHaveCSS('outline-style', 'none');
        await expect(highlight).toHaveCount(0);
        await expect(subtitle(page)).toHaveText('Write a note');
        await page.getByTestId('bar-toggle-right').click();
        await page.clock.fastForward(31000);
        await expect(subtitle(page)).toHaveCount(0);
        await expect(highlight).toHaveAttribute('d', (await line.getAttribute('d'))!);
        await expect(highlight).toHaveAttribute('stroke-width', '16');
        await expect(first).toHaveCSS('outline-style', 'none');
        await expect(second).toHaveCSS('outline-style', 'none');
        await page.getByTestId('bar-toggle-right').click();
        await demo.getByRole('button', { name: 'Stop demo' }).click();
        await expect(highlight).toHaveCount(0);
        await expect(line).toBeVisible();
    } finally {
        await request.delete(api + '/' + board.id);
        await request.delete(workerApi() + '/delete?path=' + path);
    }
});
