import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { NoAuthTokenProvider, StaticTokenProvider } from './auth.js';
import { loadConfig } from './config.js';
import { createMcpServer, isEntrypoint, tokenProvider } from './server.js';
import { ok } from './tools-common.js';

it('counts nested collections together before running any item validator or handler', async () => {
    const server = createMcpServer('test', { ...loadConfig(), logDir: '' });
    const client = new Client({ name: 'test', version: '1' });
    const check = vi.fn((s: string) => s.length > 0);
    const handle = vi.fn(() => ok('accepted'));
    server.registerTool('batch', {
        inputSchema: { groups: z.record(z.string(), z.array(z.string().refine(check))) },
    }, handle);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
        const call = (left: string[], right: string[]) =>
            client.callTool({ name: 'batch', arguments: { groups: { left, right } } });
        // The groups, left and right keys use three of the 4,096 elements.
        const half = Array<string>(2047).fill('ok');
        expect(await call(half, half)).toMatchObject({
            isError: true, content: [{ text: expect.stringContaining('4096') }],
        });
        expect(check).not.toHaveBeenCalled();
        expect(handle).not.toHaveBeenCalled();
        expect(await call(['ok', ''], [''])).toMatchObject({
            isError: true, content: [{ text: expect.stringMatching(/groups\.left\[1\].*groups\.right\[0\]/s) }],
        });
        const invalid = await call(Array<string>(200).fill(''), []);
        const [issue] = invalid.content as { text: string }[];
        expect(issue.text).toContain('groups.left[0]');
        expect(issue.text).toContain('omitted');
        expect(issue.text.length).toBeLessThanOrEqual(2048);
        expect(await call(half, half.slice(1))).toEqual(ok('accepted'));
        expect(handle).toHaveBeenCalledOnce();
    } finally {
        await client.close();
        await server.close();
    }
});

it('starts from a symlink to the bundled entry and distinguishes imported modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiao-mcp-entry-'));
    try {
        const entry = join(dir, 'server.mjs'), link = join(dir, 'hybridflow');
        writeFileSync(entry, '');
        symlinkSync(entry, link);
        expect(isEntrypoint(pathToFileURL(entry).href, link)).toBe(true);
        expect(isEntrypoint(pathToFileURL(link).href, link)).toBe(true);
        expect(isEntrypoint(import.meta.url, link)).toBe(false);
    } finally {
        rmSync(dir, {recursive:true, force:true});
    }
});

// These servers only ever run inside a worker turn, which hands them a token. There is no
// login flow left to fall back on, so the absence of a credential is a misconfiguration to report
// at startup rather than a state to run in.
describe('tokenProvider', () => {
    const configWith = (env: Record<string, string>) => {
        const saved = { ...process.env };
        Object.assign(process.env, env);
        try {
            return loadConfig();
        } finally {
            process.env = saved;
        }
    };

    it('uses a handed-over token when one is in the environment', () => {
        expect(tokenProvider(configWith({ KIAO_MCP_ACCESS_TOKEN: 'turn-abc' })))
            .toBeInstanceOf(StaticTokenProvider);
    });

    it('prefers the handed-over token over the no-auth switch', () => {
        // A turn on a `debug` worker. The token buys no access there, but it is what names
        // the user in the service's log, so it must still be sent.
        const provider = tokenProvider(
            configWith({ KIAO_MCP_ACCESS_TOKEN: 'turn-abc', KIAO_MCP_NO_AUTH: '1' }),
        );
        expect(provider).toBeInstanceOf(StaticTokenProvider);
    });

    it('falls back to no auth on a debug worker', () => {
        expect(tokenProvider(configWith({ KIAO_MCP_NO_AUTH: '1' })))
            .toBeInstanceOf(NoAuthTokenProvider);
    });

    it('refuses to start with neither, naming both variables', () => {
        expect(() => tokenProvider(configWith({}))).toThrow(/KIAO_MCP_ACCESS_TOKEN.*KIAO_MCP_NO_AUTH/s);
    });

    it('passes the token through verbatim — there is nothing to refresh', async () => {
        await expect(new StaticTokenProvider('turn-abc').getToken()).resolves.toBe('turn-abc');
    });
});
