import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';
import { StaticTokenProvider } from './auth.js';
import { loadConfig } from './config.js';
import { registerDashboard } from './dashboard-entry.js';
import { createMcpServer } from './server.js';

it('exposes a bounded Dashboard action and sends it only to the worker of this turn', async () => {
    const server = createMcpServer('test', { ...loadConfig(), logDir: '' });
    const client = new Client({ name: 'test', version: '1' });
    registerDashboard(server, 'http://127.0.0.1:1234', new StaticTokenProvider('turn-test'));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const post = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('{"controls":[]}'))
        .mockResolvedValueOnce(new Response('Sharing ended.', { status: 409 }));
    try {
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
        const call = (args: object) => client.callTool({ name: 'dashboard', arguments: { ...args } });
        expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['dashboard']);
        expect(await call({ action: 'evaluate' })).toMatchObject({ isError: true });
        expect(await call({ action: 'type', target: 'c5', text: 'a'.repeat(501) })).toMatchObject({ isError: true });
        expect(post).not.toHaveBeenCalled();
        expect(await call({ action: 'observe' })).toMatchObject({ isError: false, content: [{ text: '{"controls":[]}' }] });
        expect(post).toHaveBeenCalledWith(new URL('http://127.0.0.1:1234/hybridflow-runner/browser'), {
            method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
            headers: { Authorization: 'Bearer turn-test', 'Content-Type': 'application/json' },
            body: '{"action":"observe"}',
        });
        expect(await call({ action: 'click', target: 'c5' })).toMatchObject({
            isError: true, content: [{ text: 'Sharing ended.' }],
        });
        expect(post).toHaveBeenCalledTimes(2);
    } finally {
        post.mockRestore();
        await client.close();
        await server.close();
    }
});
