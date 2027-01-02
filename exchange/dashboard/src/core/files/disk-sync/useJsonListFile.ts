import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import debounce from 'lodash.debounce';
import { WorkerError, type WorkerClient } from 'kiao-worker';
import { FileWriteQueue } from './FileWriteQueue';

/** A panel's JSON list loads on demand and stays editable during explicit reloads. */
export function useJsonListFile<T>(
    client: WorkerClient, path: string, read: (json: unknown) => T[], serialize: (items: T[]) => string,
) {
    const [items, setItems] = useState<T[]>([]);
    const held = useRef(items);
    const [loading, setLoading] = useState(true);
    const [loaded, setLoaded] = useState(false);
    const [readFailed, setReadFailed] = useState(false);
    const [writeFailed, setWriteFailed] = useState(false);
    const failedWrite = useRef(false);
    const [readId, setReadId] = useState<number | null>(null);
    const ensureLoaded = useCallback(() => setReadId(id => id ?? 0), []);
    const reload = useCallback(() => setReadId(id => (id ?? 0) + 1), []);
    const writes = useMemo(() => new FileWriteQueue(), []);

    const save = useMemo(() => debounce((text: string) =>
        writes.enqueue(async () => {
            try {
                await client.update(path, text);
                failedWrite.current = false;
                setWriteFailed(false);
            } catch (cause) {
                failedWrite.current = true;
                setWriteFailed(true);
                console.error('Failed to save', path, cause);
            }
        }), 800), [client, path, writes]);

    useEffect(() => {
        const flush = () => { save.flush(); };
        window.addEventListener('beforeunload', flush);
        return () => { window.removeEventListener('beforeunload', flush); flush(); };
    }, [save]);

    useEffect(() => {
        if (readId === null) return;
        const beforeRead = held.current;
        let cancelled = false;
        setLoading(true);
        const load = async () => {
            if (failedWrite.current) save(serialize(held.current));
            save.flush();
            await writes.pending;
            if (failedWrite.current || cancelled) {
                if (!cancelled) setLoading(false);
                return;
            }
            try {
                const text = await client.getFileText(path, { cache: 'no-store' }).catch(cause => {
                    if (cause instanceof WorkerError && cause.response.status === 404) return '[]';
                    throw cause;
                });
                if (cancelled) return;
                const json: unknown = JSON.parse(text);
                if (!Array.isArray(json)) throw new Error('Expected a JSON array');
                const next = read(json);
                // Edits made while refreshing take precedence over this response.
                if (held.current === beforeRead) {
                    held.current = next;
                    setItems(next);
                }
                setReadFailed(false);
                setLoaded(true);
            } catch {
                if (!cancelled) setReadFailed(true);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => { cancelled = true; };
    }, [client, path, read, readId, save, serialize, writes]);

    const write = useCallback((next: T[]) => {
        held.current = next;
        setItems(next);
        save(serialize(next));
    }, [save, serialize]);

    const error: 'read' | 'write' | null = writeFailed ? 'write' : readFailed ? 'read' : null;
    return { items, held, write, loading, loaded, error, readId, ensureLoaded, reload };
}
