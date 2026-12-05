import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, workerApi } from '../harness';

test('repairs Hybridflow credentials from Tools while the services are offline', async ({ page, request }) => {
    const api = workerApi();
    const catalog = await (await request.get(`${api}/credentials`)).json();
    const original = catalog.entries.find((entry: { id: string }) => entry.id === 'KIAO_WORKER_HYBRIDFLOW');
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
        const entry = page.getByRole('region', { name: 'Hybridflow Credentials' });
        await entry.getByRole('button', { name: 'Test', exact: true }).click();
        await expect(entry.getByText(/could not reach the service/i)).toBeVisible();
        await entry.getByLabel('URL', { exact: true }).fill(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
        await entry.getByLabel('Token', { exact: true }).fill(fixtureToken);
        await entry.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(entry.getByLabel('Token', { exact: true })).toHaveValue('');
        await entry.getByRole('button', { name: 'Test', exact: true }).click();
        await expect(entry.getByText('Tested successfully')).toBeVisible();
        const proxied = await request.get(new URL('/api/hybridflow/boards', page.url()).href);
        expect(proxied.status()).toBe(200);
        const listing = await (await request.get(`${api}/credentials`)).text();
        expect(listing).not.toContain(fixtureToken);
        expect(JSON.parse(listing).entries.find((item: {id: string}) => item.id === original.id).tested).toBe(true);
    } finally {
        if (original.url) await request.put(path, { data: { url: original.url, secret: process.env.E2E_HYBRIDFLOW_TOKEN || '' } });
        else await request.delete(path);
        await new Promise<void>(resolve => upstream.close(() => resolve()));
    }
});
