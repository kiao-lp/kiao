import { afterEach, describe, expect, it, vi } from 'vitest';
import { HybridflowClient } from './HybridflowClient';

describe('HybridflowClient', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('loads every page of start events across boards', async () => {
        const fetched = vi.fn(async (url: string) => {
            const query = new URL(url).searchParams;
            expect(query.get('kind')).toBe('card');
            const type = query.get('type');
            const offset = query.get('offset');
            return Response.json({ hits: [{ id: type + '-' + offset }], nextOffset: type === 'start' && offset === '0' ? 100 : undefined });
        });
        vi.stubGlobal('fetch', fetched);
        const client = new HybridflowClient('http://localhost/api/hybridflow', () => undefined);
        expect((await client.startEvents()).map(hit => hit.id)).toEqual(['start-0', 'start-100', 'kiao-ready-0']);
    });

    it('requests archives only for an explicit history read', async () => {
        const fetched = vi.fn(async (_url: string) => Response.json({ flowNodes: [] }));
        vi.stubGlobal('fetch', fetched);
        const client = new HybridflowClient('/api/hybridflow', () => undefined);
        await client.board('cycle');
        await client.board('cycle', undefined, true);
        expect(fetched.mock.calls.map(([url]) => url)).toEqual([
            '/api/hybridflow/boards/cycle', '/api/hybridflow/boards/cycle?archived=1',
        ]);
    });

    it('reads boards from the store itself', async () => {
        const fetched = vi.fn(async () => new Response(
            JSON.stringify({ boards: [] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
        vi.stubGlobal('fetch', fetched);
        const client = new HybridflowClient('http://localhost/api/hybridflow', () => undefined);

        await client.boards();

        expect(fetched).toHaveBeenCalledWith(
            'http://localhost/api/hybridflow/boards',
            expect.objectContaining({ cache: 'no-store' }),
        );
    });
});
