import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createWorkerClient } from './workerClient';

describe('createWorkerClient', () => {
    const jsonOk = () =>
        ({ ok: true, status: 200, statusText: 'OK', json: async () => ({}) }) as Response;


    const freshening = (token: { current: string }) => {
        const freshenToken = vi.fn(async () => { token.current = 'fresh'; });
        return { freshenToken, getToken: () => token.current };
    };

    const headersOf = (fetchMock: ReturnType<typeof vi.fn>): Record<string, string> =>
        (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;

    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchMock = vi.fn(async () => jsonOk());
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => vi.unstubAllGlobals());

    it('runs an action on the token the top-up just produced, not the one it replaced', async () => {
        const token = { current: 'stale' };
        const { freshenToken, getToken } = freshening(token);

        await createWorkerClient(getToken, freshenToken).runAction('doc.publish', 'docs/u.md', {});

        expect(freshenToken).toHaveBeenCalledTimes(1);
        expect(headersOf(fetchMock).Authorization).toBe('Bearer fresh');
    });

    it('leaves every other call alone — a listing must not renew a token', async () => {
        const token = { current: 'stale' };
        const { freshenToken, getToken } = freshening(token);

        await createWorkerClient(getToken, freshenToken).listFiles('units');

        expect(freshenToken).not.toHaveBeenCalled();
        expect(headersOf(fetchMock).Authorization).toBe('Bearer stale');
    });

    it('sends no bearer at all in a build without security', async () => {
        await createWorkerClient().listFiles('units');

        const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
        expect(init?.headers).toBeUndefined();
    });

    it('uses the session bearer for reading bytes and saving a document', async () => {
        fetchMock.mockResolvedValue(new Response('document', { status: 200 }));
        const client = createWorkerClient(() => 'owner-token');

        expect(await client.getFileText('private/a b.md')).toBe('document');
        await client.update('private/a b.md', 'edited document');

        expect(fetchMock.mock.calls).toHaveLength(2);
        for (const [url, init] of fetchMock.mock.calls) {
            expect(new URL(url).searchParams.get('path')).toBe('private/a b.md');
            expect(init.headers.Authorization).toBe('Bearer owner-token');
        }
        expect(fetchMock.mock.calls[1][1].method).toBe('PUT');
    });

    it.each([412, 500])('keeps the revision precondition when a save fails with %i', async status => {
        const client = createWorkerClient(() => 'owner-token');
        const upload = vi.spyOn(client, 'upload').mockResolvedValue(undefined);
        fetchMock.mockResolvedValueOnce(new Response('Cannot replace document', { status }));

        await expect(client.updateFileIfMatch('private/a b.md', 'edited', '"revision-1"'))
            .rejects.toMatchObject({ response: { status } });

        expect(fetchMock).toHaveBeenCalledOnce();
        expect(headersOf(fetchMock)).toMatchObject({ 'If-Match': '"revision-1"', Authorization: 'Bearer owner-token' });
        expect(upload).not.toHaveBeenCalled();
    });

    it('requires a revision on both sides of a conditional save', async () => {
        const client = createWorkerClient();
        await expect(client.updateFileIfMatch('a.md', 'edited', '')).rejects.toThrow(/revision/);
        expect(fetchMock).not.toHaveBeenCalled();

        fetchMock.mockResolvedValueOnce(new Response(null, { status: 204, headers: { ETag: '"next"' } }));
        await expect(client.updateFileIfMatch('a.md', 'edited', '"first"')).resolves.toBe('"next"');
        fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
        await expect(client.updateFileIfMatch('a.md', 'edited again', '"next"')).rejects.toThrow(/revision/);
    });

    it('carries the current session bearer in media and download URLs', async () => {
        const token = { current: 'owner-token' };
        const client = createWorkerClient(() => token.current);
        const first = new URL(await client.getDownloadUrl('private/épisode.mp3'));
        expect(first.pathname).toBe('/api/files/getFile');
        expect(first.searchParams.get('path')).toBe('private/épisode.mp3');
        expect(first.searchParams.get('access_token')).toBe('owner-token');

        token.current = 'renewed-owner-token';
        expect(new URL(await client.getDownloadUrl('private/épisode.mp3')).searchParams.get('access_token'))
            .toBe('renewed-owner-token');
    });

    it('creates a ZIP with one authenticated request and returns the chosen store path', async () => {
        const client = createWorkerClient(() => 'owner-token');
        const folder = 'docs/été + 50% & more';
        const result = { path: `${folder} (copy).zip` };
        fetchMock.mockResolvedValueOnce(Response.json(result));
        await expect(client.createZip(folder)).resolves.toEqual(result);
        expect(fetchMock).toHaveBeenCalledOnce();
        const [url, init] = fetchMock.mock.calls[0];
        expect(new URL(url).pathname).toBe('/api/files/zip');
        expect(new URL(url).searchParams.get('path')).toBe(folder);
        expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer owner-token' } });

        fetchMock.mockResolvedValueOnce(new Response(null, { status: 409 }));
        await expect(client.createZip(folder)).rejects.toMatchObject({ response: { status: 409 } });
    });

    it('offers the UTF-8 archive name and falls back safely on invalid metadata', async () => {
        const client = createWorkerClient();
        let offeredName: string | undefined;
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            offeredName = this.download;
        });
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:archive');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const fallback = 'attachment; filename="archive.zip"';
        const extended = fallback + "; filename*=utf-8''%C3%A9t%C3%A9%3B%20%E6%97%85%20+%2050%25.zip";
        try {
            for (const [header, want, filename] of [
                [extended, 'été; 旅 + 50%.zip'],
                [extended, 'custom.zip', 'custom.zip'],
                ['attachment; filename="notes; 2026.zip"', 'notes; 2026.zip'],
                [fallback + "; filename*=UTF-8''%FF.zip", 'archive.zip'],
                [fallback + "; filename*=UTF-8''..%2Fwrong.zip", 'archive.zip'],
                [fallback + '; filename*0=unused', 'archive.zip'],
                ['attachment; filename="../wrong.zip"', 'local.txt'],
                [fallback + '; extra=' + 'x'.repeat(4096), 'local.txt'],
                ['', 'local.txt'],
            ]) {
                offeredName = undefined;
                fetchMock.mockResolvedValueOnce(new Response('bytes', { headers: { 'Content-Disposition': header } }));
                await client.download('folder/local.txt', { filename });
                expect(offeredName).toBe(want);
            }
        } finally {
            vi.restoreAllMocks();
        }
    });

    it('preserves unauthorized and forbidden statuses for the caller', async () => {
        const client = createWorkerClient(() => 'test-token');
        for (const status of [401, 403]) {
            fetchMock.mockResolvedValue(new Response('', { status }));
            await expect(client.getFileText('private/document.md')).rejects.toMatchObject({ response: { status } });
            await expect(client.update('private/document.md', 'edited')).rejects.toMatchObject({ response: { status } });
        }
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });
});
