import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it, vi } from 'vitest';
import { startHybridflowServer } from './hybridflow-entry.js';

const { connectStdio } = vi.hoisted(() => ({ connectStdio: vi.fn<() => InMemoryTransport>() }));
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
    StdioServerTransport: class { constructor() { return connectStdio(); } },
}));

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it('initializes and lists tools with an unavailable store, then serves a recovered store', async () => {
    vi.stubEnv('KIAO_MCP_DIAGNOSTIC', '1');
    vi.stubEnv('KIAO_MCP_ACCESS_TOKEN', 'test-turn-token');
    vi.stubEnv('KIAO_MCP_LOG', '0');
    vi.stubEnv('WORKER_URL', 'http://127.0.0.1:8080');
    const fetch = vi.fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response('Hybridflow store is temporarily unavailable', { status: 503 }))
        .mockResolvedValueOnce(Response.json({ boards: [] }));
    vi.stubGlobal('fetch', fetch);

    const [clientSide, stdio] = InMemoryTransport.createLinkedPair();
    connectStdio.mockReturnValue(stdio);
    const client = new Client({ name: 'test', version: '1' });
    try {
        await startHybridflowServer();
        await client.connect(clientSide);
        const listed = await client.listTools();
        expect(listed.tools.some(tool => tool.name === 'board_list')).toBe(true);
        expect(fetch).not.toHaveBeenCalled();

        const listBoards = () => client.callTool({ name: 'board_list', arguments: {} });
        expect(await listBoards()).toMatchObject({
            isError: true,
            content: [{ text: expect.stringMatching(/503.*store is temporarily unavailable/s) }],
        });
        expect(await listBoards()).toMatchObject({ content: [{ text: expect.stringContaining('"boards"') }] });
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('/hybridflow-runner/boards'), expect.objectContaining({
            method: 'GET',
            headers: { Authorization: 'Bearer test-turn-token' },
        }));
    } finally {
        await client.close();
        await stdio.close();
    }
});
