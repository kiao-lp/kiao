import JSZip from 'jszip';
import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('creates ZIPs beside folders from the browser and tree without overwriting a previous ZIP', async ({ page, request }) => {
    const parent = `zip-${Date.now()}`;
    const name = 'été + 50%';
    const folder = `${parent}/${name}`;
    const content = Buffer.from([0, 1, 2, 255]);
    const inBrowser = (path: string) => page.getByTestId(`browser-item-${path}`);
    const inTree = (path: string) => page.getByTestId(`nav-item-${path}`);
    const command = page.getByRole('menuitem', { name: 'Create ZIP', exact: true });

    try {
        const created = await request.post(`${workerApi()}/createFolder?path=${encodeURIComponent(folder)}`);
        expect(created.ok()).toBeTruthy();
        await page.goto(parent);
        await inBrowser(folder).click({ button: 'right' });
        await command.click();
        await expect(inBrowser(`${folder}.zip`)).toBeVisible();
        await expect(inTree(`${folder}.zip`)).toBeVisible();

        const file = `${folder}/sub/data.bin`;
        const uploaded = await request.put(`${workerApi()}/update?path=${encodeURIComponent(file)}`, {
            multipart: { file: { name: 'data.bin', mimeType: 'application/octet-stream', buffer: content } },
        });
        expect(uploaded.ok()).toBeTruthy();
        await inTree(folder).click({ button: 'right' });
        await command.click();
        const copy = `${folder} (copy).zip`;
        await expect(inTree(copy)).toBeVisible();
        await expect(inBrowser(copy)).toBeVisible();
        const readZip = async (path: string) => {
            const response = await request.get(fileUrl(path));
            expect(response.ok()).toBeTruthy();
            return JSZip.loadAsync(await response.body());
        };
        const original = await readZip(`${folder}.zip`);
        expect(Object.keys(original.files)).toEqual([`${name}/`]);
        const archive = await readZip(copy);
        expect(await archive.file(`${name}/sub/data.bin`)?.async('nodebuffer')).toEqual(content);

        await page.locator('.cms-folder-row').filter({ has: inBrowser(folder) })
            .getByRole('button', { name: 'File actions' }).click();
        await command.click();
        await expect(inBrowser(`${folder} (copy 2).zip`)).toBeVisible();

        const progress = page.getByText(`Creating ZIP of /${folder}…`);
        await expect(progress).toHaveCount(0);
        let finish!: () => void;
        const paused = new Promise<void>(resolve => { finish = resolve; });
        await page.route('**/api/files/zip?*', async route => {
            await paused;
            await route.continue();
        });
        await page.locator('.cms-view-mode-grid').click();
        await page.locator('.cms-file-tile').filter({ has: inBrowser(folder) }).click({ button: 'right' });
        await command.click();
        try {
            await expect(progress).toBeVisible();
            await inTree(folder).click();
            await expect(inBrowser(`${folder}/sub`)).toBeVisible();
        } finally {
            finish();
        }
        await expect(inTree(`${folder} (copy 3).zip`)).toBeVisible();
        await expect(progress).toHaveCount(0);
        await expect(inBrowser(`${folder}/sub`)).toBeVisible();
    } finally {
        await request.delete(`${workerApi()}/delete?path=${parent}`);
    }
});
