import { act, renderHook } from '@testing-library/react';
import { WorkerError, type WorkerClient } from 'kiao-worker';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useJsonListFile } from './useJsonListFile';

const path = 'sources.json';
const read = (list: unknown) => list as string[];

function setup() {
    const getFileText = vi.fn(async () => '["one"]');
    const update = vi.fn(async () => {});
    const client = { getFileText, update } as unknown as WorkerClient;
    const { result } = renderHook(() => useJsonListFile(client, path, read, JSON.stringify));
    const reload = () => act(async () => result.current.reload());
    return { result, getFileText, update, reload };
}

describe('useJsonListFile', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('treats a missing file as an empty list and preserves data on other read failures', async () => {
        const { result, getFileText, reload } = setup();
        getFileText.mockRejectedValueOnce(new WorkerError('Error', 500, 'Error'));
        await reload();
        expect(result.current.loaded).toBe(false);
        expect(result.current.error).toBe('read');
        await reload();
        expect(result.current.loaded).toBe(true);
        expect(result.current.items).toEqual(['one']);
        getFileText.mockResolvedValueOnce('[').mockResolvedValueOnce('{}')
            .mockRejectedValueOnce(new WorkerError('Error', 500, 'Error'));
        for (let i = 0; i < 3; i++) {
            await reload();
            expect(result.current.items).toEqual(['one']);
            expect(result.current.error).toBe('read');
        }
        getFileText.mockRejectedValueOnce(new WorkerError('Missing', 404, 'Not found'));
        await reload();
        expect(result.current.error).toBeNull();
        expect(result.current.items).toEqual([]);
    });

    it('preserves edits while a read is in flight and reports a concurrent read failure', async () => {
        const { result, getFileText, update, reload } = setup();
        await reload();
        let rejectRead!: (cause: Error) => void;
        getFileText.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject; }));
        await reload();
        expect(result.current.loading).toBe(true);
        act(() => result.current.write(['two']));
        await act(async () => rejectRead(new Error('Offline')));

        expect(result.current.items).toEqual(['two']);
        expect(result.current.loading).toBe(false);
        expect(result.current.error).toBe('read');

        await act(async () => { window.dispatchEvent(new Event('beforeunload')); });
        expect(update).toHaveBeenLastCalledWith(path, '["two"]');
        expect(result.current.error).toBe('read');
    });

    it('retries an unsaved list before reading it again', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { result, getFileText, update, reload } = setup();
        await reload();
        update.mockRejectedValueOnce(new Error('Offline'));
        act(() => result.current.write(['two']));
        await reload();
        expect(result.current.error).toBe('write');
        expect(result.current.loading).toBe(false);
        expect(result.current.items).toEqual(['two']);
        expect(getFileText).toHaveBeenCalledTimes(1);
        getFileText.mockResolvedValueOnce('["two"]');
        await reload();
        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenLastCalledWith(path, '["two"]');
        expect(result.current.items).toEqual(['two']);
        expect(result.current.error).toBeNull();
    });
});
